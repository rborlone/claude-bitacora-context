// Worker de Cloudflare: expone las operaciones de motor.js sobre D1, protegidas con un token.
// POST /api  { op, args }  con  Authorization: Bearer <TOKEN>  →  { resultado } o { error }
import { ESQUEMA, OPERACIONES as OPERACIONES_MOTOR } from '../motor.js';
import { ESQUEMA_NOTAS, OPERACIONES_NOTAS } from '../notas/notas-d1.js';
import { OPERACIONES_CONTEXTO } from './contexto.js';
import { ESQUEMA_REPOS } from './memorias.js';

const OPERACIONES = { ...OPERACIONES_MOTOR, ...OPERACIONES_NOTAS, ...OPERACIONES_CONTEXTO };

// Adaptador de D1 para motor.js.
export function adaptadorD1(d1) {
  const preparar = ({ sql, args = [] }) => d1.prepare(sql).bind(...args);
  return {
    async todos(sql, args = []) { return (await preparar({ sql, args }).all()).results; },
    async lote(sentencias) {
      const rs = await d1.batch(sentencias.map(preparar));
      return rs.map(r => ({ filas: r.results ?? [] }));
    },
  };
}

// Comparación en tiempo constante, para no revelar el token por diferencias de tiempo.
function iguales(a, b) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let dif = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) dif |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return dif === 0;
}

const json = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status, headers: { 'content-type': 'application/json' } });

let esquemaListo = false;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname !== '/api' || req.method !== 'POST') return json({ error: 'No encontrado' }, 404);
    if (!env.TOKEN || env.TOKEN.length < 32) return json({ error: 'El Worker no tiene un TOKEN configurado' }, 500);
    const auth = req.headers.get('authorization') || '';
    if (!iguales(auth, `Bearer ${env.TOKEN}`)) return json({ error: 'No autorizado' }, 401);

    let op, args;
    try { ({ op, args = {} } = await req.json()); } catch { return json({ error: 'JSON inválido' }, 400); }
    if (!Object.hasOwn(OPERACIONES, op)) return json({ error: `Operación desconocida: ${op}` }, 400);

    try {
      if (!esquemaListo) {
        await env.DB.batch([...ESQUEMA, ...ESQUEMA_NOTAS, ...ESQUEMA_REPOS].map(sql => env.DB.prepare(sql)));
        esquemaListo = true;
      }
      return json({ resultado: await OPERACIONES[op](adaptadorD1(env.DB), args) ?? null });
    } catch (e) {
      return json({ error: e.message }, e.estado || 500);
    }
  },
};
