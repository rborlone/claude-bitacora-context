// Servidor de la app de notas. Solo escucha en 127.0.0.1 y la API exige el token de la sesión en una cabecera,
// así que otra página abierta en el navegador no puede leer ni modificar las notas.
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { CABECERAS, ErrorNotas } from './comun.js';

const JS = 'text/javascript; charset=utf-8';
const ESTATICOS = {
  '/': ['web/index.html', 'text/html; charset=utf-8'],
  '/app.js': ['web/app.js', JS],
  '/vendor.js': ['web/vendor.js', JS],
  '/enlaces.js': ['web/enlaces.js', JS],
  '/formato.js': ['web/formato.js', JS],
  '/csv.js': ['web/csv.js', JS],
  '/tabla.js': ['web/tabla.js', JS],
  '/diferencias.js': ['web/diferencias.js', JS],
  '/grafo.js': ['web/grafo.js', JS],
  '/memorias.js': ['web/memorias.js', JS],
  '/diagramas.js': ['web/diagramas.js', JS],
  '/tema.js': ['web/tema.js', JS],
  '/estilo.css': ['web/estilo.css', 'text/css; charset=utf-8'],
};
const IMAGENES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif',
};
const MAX_CUERPO = 20 * 1024 * 1024;

async function leerCuerpo(req) {
  const partes = [];
  let total = 0;
  for await (const p of req) {
    total += p.length;
    if (total > MAX_CUERPO) throw new ErrorNotas(413, 'La nota es demasiado grande');
    partes.push(p);
  }
  try {
    const cuerpo = JSON.parse(Buffer.concat(partes).toString('utf8'));
    if (cuerpo && typeof cuerpo === 'object') return cuerpo;
  } catch {}
  throw new ErrorNotas(400, 'JSON inválido');
}

// `alCambiar` se llama después de cada escritura (para reindexar la carpeta en la bitácora).
// `sincronia` entrega el estado de la sincronización con la nube, para mostrarlo en la app.
export async function iniciarServidor({ boveda, puerto = 0, alCambiar = () => {}, sincronia = () => null }) {
  const token = randomBytes(32).toString('hex');
  const esperado = Buffer.from(token);
  const autorizado = req => {
    const t = Buffer.from(String(req.headers['x-bitacora-token'] || ''));
    return t.length === esperado.length && timingSafeEqual(t, esperado);
  };

  const RUTAS = {
    'GET /api/arbol': () => boveda.arbol(),
    'GET /api/revision': () => ({ rev: boveda.revision(), sincronia: sincronia() }),
    'GET /api/grafo': () => boveda.grafo(),
    'GET /api/nota': q => boveda.leer(q.get('ruta')),
    'GET /api/buscar': q => boveda.buscar({ consulta: q.get('q'), proyecto: q.get('proyecto') }),
    'PUT /api/nota': (_, c) => boveda.guardar(c),
    'POST /api/nota': (_, c) => boveda.crear(c),
    'POST /api/carpeta': (_, c) => boveda.crearCarpeta(c),
    'POST /api/proyecto': (_, c) => boveda.crearProyecto(c),
    'POST /api/mover': (_, c) => boveda.mover(c),
    'POST /api/borrar': (_, c) => boveda.borrar(c),
  };

  const servidor = createServer(async (req, res) => {
    const enviar = (estado, cuerpo, tipo = 'application/json; charset=utf-8') => {
      res.writeHead(estado, { ...CABECERAS, 'content-type': tipo });
      res.end(cuerpo);
    };
    const json = (estado, datos) => enviar(estado, JSON.stringify(datos));
    try {
      // Sin esto, un dominio ajeno que resuelva a 127.0.0.1 (DNS rebinding) pasaría por esta app.
      const { port } = servidor.address();
      if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host)) return json(403, { error: 'Host no permitido' });
      const url = new URL(req.url, `http://127.0.0.1:${port}`);

      if (req.method === 'GET' && Object.hasOwn(ESTATICOS, url.pathname)) {
        const [archivo, tipo] = ESTATICOS[url.pathname];
        return enviar(200, readFileSync(new URL(archivo, import.meta.url)), tipo);
      }
      if (!url.pathname.startsWith('/api/')) return json(404, { error: 'No encontrado' });
      if (!autorizado(req)) return json(401, { error: 'No autorizado' });

      if (req.method === 'GET' && url.pathname === '/api/imagen') {
        const ruta = url.searchParams.get('ruta') || '';
        const tipo = IMAGENES[extname(ruta).toLowerCase()];
        if (!tipo) return json(415, { error: 'No es una imagen' });
        return enviar(200, boveda.adjunto(ruta), tipo);
      }
      const clave = `${req.method} ${url.pathname}`;
      if (!Object.hasOwn(RUTAS, clave)) return json(404, { error: 'No encontrado' });
      const escribe = req.method !== 'GET';
      const r = RUTAS[clave](url.searchParams, escribe ? await leerCuerpo(req) : undefined);
      json(200, r);
      if (escribe) alCambiar();
    } catch (e) {
      if (!(e instanceof ErrorNotas)) console.error(e);
      if (!res.headersSent) json(e.estado || 500, { error: e.message });
    }
  });

  const escuchar = p => new Promise((ok, mal) => {
    servidor.once('error', mal);
    servidor.listen(p, '127.0.0.1', () => { servidor.off('error', mal); ok(); });
  });
  try { await escuchar(puerto); }
  catch (e) { if (e.code !== 'EADDRINUSE' || !puerto) throw e; await escuchar(0); }

  const origen = `http://127.0.0.1:${servidor.address().port}`;
  return { servidor, token, origen, url: `${origen}/#token=${token}` };
}
