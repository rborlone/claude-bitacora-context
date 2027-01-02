// Worker de la app de notas en línea: la misma interfaz de la app local, sobre las notas guardadas en D1.
// Es un Worker aparte del de la API: este atiende a personas, con su sesión, y el otro a los equipos, con su token.
import { adaptadorD1 } from './worker.js';
import { configurado, irAGoogle, quienEntra, salir, volverDeGoogle } from './acceso.js';
import { ESQUEMA_ACCESO, bovedaPara, equipoPara, personasPara } from './permisos.js';
import { ESQUEMA_REPOS, memoriasPara } from './memorias.js';
import { ESQUEMA_TOKENS, quienConecta, tokensDe } from './tokens.js';
import { CABECERAS, ErrorNotas, falla } from '../notas/comun.js';
import { ESQUEMA } from '../motor.js';
import { ESQUEMA_NOTAS } from '../notas/notas-d1.js';

const ARCHIVOS = new Set(['/', '/app.js', '/vendor.js', '/enlaces.js', '/formato.js', '/csv.js', '/tabla.js', '/diferencias.js', '/grafo.js', '/memorias.js', '/diagramas.js', '/tema.js', '/estilo.css', '/LICENCIAS.txt']);
const MAX_CUERPO = 4_000_000;
const json = (cuerpo, status = 200, extra = {}) => new Response(JSON.stringify(cuerpo), {
  status, headers: { ...CABECERAS, 'content-type': 'application/json; charset=utf-8', ...extra },
});

const escapar = t => t.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
function paginaEntrar({ error = '', correo = '' } = {}, status = 200) {
  return new Response(`<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><title>Entrar · Notas</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/estilo.css"><script src="/tema.js"></script></head>
<body class="entrada"><main><h1>Notas</h1>${error ? `<p role="alert">${escapar(error)}</p>` : ''}${correo ? `<p>Entraste como ${escapar(correo)}.</p>` : ''}
<a class="principal" href="/entrar">${correo ? 'Usar otra cuenta de Google' : 'Entrar con Google'}</a></main></body></html>`,
  { status, headers: { ...CABECERAS, 'content-type': 'text/html; charset=utf-8' } });
}

// (notas, consulta, cuerpo, personas, llaves, memorias) → respuesta
const RUTAS = {
  'GET /api/arbol': b => b.arbol(),
  'GET /api/revision': async b => ({ rev: await b.revision() }),
  'GET /api/grafo': b => b.grafo(),
  'GET /api/nota': (b, q) => b.leer(q.get('ruta')),
  'GET /api/buscar': (b, q) => b.buscar({ consulta: q.get('q'), proyecto: q.get('proyecto') }),
  'GET /api/historial': (b, q) => b.historial(q.get('ruta')),
  'GET /api/version': (b, q) => b.version(q.get('ruta'), q.get('id')),
  'GET /api/borradas': b => b.borradas(),
  'POST /api/restaurar': (b, q, c) => b.restaurar(c),
  'PUT /api/nota': (b, q, c) => b.guardar(c),
  'POST /api/nota': (b, q, c) => b.crear(c),
  'POST /api/carpeta': (b, q, c) => b.crearCarpeta(c),
  'POST /api/proyecto': (b, q, c) => b.crearProyecto(c),
  'POST /api/mover': (b, q, c) => b.mover(c),
  'POST /api/borrar': (b, q, c) => b.borrar(c),
  'GET /api/personas': (b, q, c, p) => p.listar(),
  'POST /api/permiso': (b, q, c, p) => p.permiso(c),
  'POST /api/general': (b, q, c, p) => p.general(c),
  'POST /api/quitar-persona': (b, q, c, p) => p.quitar(c),
  'GET /api/llaves': (b, q, c, p, t) => t.listar(),
  'POST /api/llaves': (b, q, c, p, t) => t.crear(c),
  'POST /api/anular-llave': (b, q, c, p, t) => t.anular(c),
  'GET /api/memorias': (b, q, c, p, t, m) => m.listar({ consulta: q.get('q'), proyecto: q.get('proyecto'), notas: q.get('notas'), tipo: q.get('tipo'), estado: q.get('estado'), limite: q.get('limite') }),
  'POST /api/repositorios': (b, q, c, p, t, m) => m.asignar(c),
  'PUT /api/memoria': (b, q, c, p, t, m) => m.corregir(c),
  'GET /api/memorias-grafo': (b, q, c, p, t, m) => m.grafo(),
  'POST /api/marcar-memoria': (b, q, c, p, t, m) => m.marcar(c),
  'POST /api/borrar-memoria': (b, q, c, p, t, m) => m.borrar(c),
};
async function leerCuerpo(req) {
  const texto = await req.text();
  if (texto.length > MAX_CUERPO) falla(413, 'La nota es demasiado grande');
  let cuerpo;
  try { cuerpo = JSON.parse(texto); } catch {}
  return cuerpo && typeof cuerpo === 'object' ? cuerpo : falla(400, 'JSON inválido');
}

let esquemaListo = false;

export default {
  async fetch(req, env) {
    try {
      if (!configurado(env)) return json({ error: 'Falta configurar el acceso (npm run configurar-web)' }, 503);
      const url = new URL(req.url), clave = `${req.method} ${url.pathname}`;
      const ad = adaptadorD1(env.DB);
      if (!esquemaListo) {
        await env.DB.batch([...ESQUEMA, ...ESQUEMA_NOTAS, ...ESQUEMA_ACCESO, ...ESQUEMA_TOKENS, ...ESQUEMA_REPOS].map(sql => env.DB.prepare(sql)));
        esquemaListo = true;
      }

      if (clave === 'GET /entrar') return irAGoogle(req, env);
      if (clave === 'GET /entrar/google') {
        const r = await volverDeGoogle(req, env, ad);
        if (r.error) return paginaEntrar(r, 403);
        const cabeceras = new Headers({ location: '/', 'cache-control': 'no-store' });
        r.galletas.forEach(g => cabeceras.append('set-cookie', g));
        return new Response(null, { status: 302, headers: cabeceras });
      }
      if (req.method === 'GET' && ARCHIVOS.has(url.pathname)) {
        // El código de la interfaz es público; los datos solo salen por /api.
        if (url.pathname === '/' && !await quienEntra(req, env, ad)) return paginaEntrar();
        const r = await env.ASSETS.fetch(req);
        const cabeceras = new Headers(r.headers);
        for (const [k, v] of Object.entries(CABECERAS)) cabeceras.set(k, v);
        // Es pesado y público: el navegador lo guarda y solo pregunta si cambió.
        if (url.pathname === '/diagramas.js') cabeceras.set('cache-control', 'private, no-cache');
        return new Response(r.body, { status: r.status, headers: cabeceras });
      }
      // Los equipos conectados con una llave personal: { op, args }, como en la API. La cookie de sesión no sirve aquí.
      if (clave === 'POST /api') {
        const persona = await quienConecta(req, env, ad);
        if (!persona) return json({ error: 'La llave no es válida o fue anulada' }, 401);
        const { op, args } = await leerCuerpo(req), ops = equipoPara(ad, persona);
        if (!Object.hasOwn(ops, op)) return json({ error: 'Operación desconocida' }, 400);
        return json({ resultado: await ops[op](args ?? {}) ?? null });
      }
      if (!url.pathname.startsWith('/api/')) return json({ error: 'No encontrado' }, 404);

      const persona = await quienEntra(req, env, ad);
      if (!persona) return json({ error: 'No has iniciado sesión' }, 401);
      // La sesión va en una cookie: exigir una cabecera propia impide que otra página haga la petición.
      if (!req.headers.get('x-bitacora-token')) return json({ error: 'Falta la cabecera de la app' }, 403);
      if (clave === 'POST /api/salir') return json({}, 200, { 'set-cookie': await salir(req, ad) });
      if (!Object.hasOwn(RUTAS, clave)) return json({ error: 'No encontrado' }, 404);

      const cuerpo = req.method === 'GET' ? undefined : await leerCuerpo(req);
      return json(await RUTAS[clave](bovedaPara(ad, persona), url.searchParams, cuerpo, personasPara(ad, env, persona), tokensDe(ad, persona), memoriasPara(ad, persona)));
    } catch (e) {
      if (e instanceof ErrorNotas) return json({ error: e.message }, e.estado);
      console.error(e);
      return json({ error: 'Error interno' }, 500);
    }
  },
};
