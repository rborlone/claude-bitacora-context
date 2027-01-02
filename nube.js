// Cliente de la nube: las mismas operaciones de motor.js, ejecutadas en el Worker por HTTPS.
import { OPERACIONES } from './motor.js';
import { OPERACIONES_NOTAS } from './notas/notas-d1.js';
import { OPERACIONES_CONTEXTO } from './nube/contexto.js';

// Por defecto espera 15 s y reintenta una vez si falla la red (todas las operaciones se pueden repetir: las claves evitan
// duplicados). Los hooks, que Claude Code corta a los 10 s, usan una espera menor y sin reintento.
export function clienteNube({ url, token, espera = 15000, reintentos = 1 }) {
  async function intentar(op, args) {
    let r;
    try {
      r = await fetch(`${url}/api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ op, args }),
        signal: AbortSignal.timeout(espera),
      });
    } catch (e) {
      const err = new Error(`No se pudo conectar con la nube (${url}): ${e.cause?.code || e.name}`);
      err.red = true;
      throw err;
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(`La nube respondió ${r.status}: ${j.error || r.statusText}`), { estado: r.status });
    return j.resultado;
  }
  async function llamar(op, args) {
    for (let i = 0; ; i++) {
      try { return await intentar(op, args); }
      catch (e) { if (!e.red || i >= reintentos) throw e; }
    }
  }
  return Object.fromEntries(Object.keys({ ...OPERACIONES, ...OPERACIONES_NOTAS, ...OPERACIONES_CONTEXTO }).map(op => [op, (args = {}) => llamar(op, args)]));
}
