// Worker de la app de notas en línea: la misma interfaz de la app local, sobre las notas guardadas en D1.
// Es un Worker aparte del de la API: este atiende a personas, con su sesión, y el otro a los equipos, con su token.
import { adaptadorD1 } from './worker.js';
import { configurado, irAGoogle, quienEntra, salir, volverDeGoogle } from './acceso.js';
import { ESQUEMA_ACCESO, bovedaPara, personasPara } from './permisos.js';
import { CABECERAS, ErrorNotas } from '../notas/comun.js';
import { ESQUEMA_NOTAS } from '../notas/notas-d1.js';

const ARCHIVOS = new Set(['/', '/app.js', '/vendor.js', '/enlaces.js', '/diferencias.js', '/tema.js', '/estilo.css', '/LICENCIAS.txt']);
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

// (notas, consulta, cuerpo, personas) → respuesta
const RUTAS = {
  'GET /api/arbol': b => b.arbol(),
  'GET /api/revision': async b => ({ rev: await b.revision() }),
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
};

let esquemaListo = false;

export default {
  async fetch(req, env) {
    try {
      if (!configurado(env)) return json({ error: 'Falta configurar el acceso (npm run configurar-web)' }, 503);
      const url = new URL(req.url), clave = `${req.method} ${url.pathname}`;
      const ad = adaptadorD1(env.DB);
      if (!esquemaListo) {
        await env.DB.batch([...ESQUEMA_NOTAS, ...ESQUEMA_ACCESO].map(sql => env.DB.prepare(sql)));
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
        return new Response(r.body, { status: r.status, headers: cabeceras });
      }
      if (!url.pathname.startsWith('/api/')) return json({ error: 'No encontrado' }, 404);

      const persona = await quienEntra(req, env, ad);
      if (!persona) return json({ error: 'No has iniciado sesión' }, 401);
      // La sesión va en una cookie: exigir una cabecera propia impide que otra página haga la petición.
      if (!req.headers.get('x-bitacora-token')) return json({ error: 'Falta la cabecera de la app' }, 403);
      if (clave === 'POST /api/salir') return json({}, 200, { 'set-cookie': await salir(req, ad) });
      if (!Object.hasOwn(RUTAS, clave)) return json({ error: 'No encontrado' }, 404);

      let cuerpo;
      if (req.method !== 'GET') {
        const texto = await req.text();
        if (texto.length > MAX_CUERPO) return json({ error: 'La nota es demasiado grande' }, 413);
        try { cuerpo = JSON.parse(texto); } catch {}
        if (!cuerpo || typeof cuerpo !== 'object') return json({ error: 'JSON inválido' }, 400);
      }
      return json(await RUTAS[clave](bovedaPara(ad, persona), url.searchParams, cuerpo, personasPara(ad, env, persona)));
    } catch (e) {
      if (e instanceof ErrorNotas) return json({ error: e.message }, e.estado);
      console.error(e);
      return json({ error: 'Error interno' }, 500);
    }
  },
};
