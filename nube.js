// Cliente de la nube: las mismas operaciones de motor.js, ejecutadas en el Worker por HTTPS.
import { OPERACIONES } from './motor.js';

export function clienteNube({ url, token, espera = 8000 }) {
  async function llamar(op, args) {
    let r;
    try {
      r = await fetch(`${url}/api`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ op, args }),
        signal: AbortSignal.timeout(espera),
      });
    } catch (e) {
      throw new Error(`No se pudo conectar con la nube (${url}): ${e.cause?.code || e.name}`);
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`La nube respondió ${r.status}: ${j.error || r.statusText}`);
    return j.resultado;
  }
  return Object.fromEntries(Object.keys(OPERACIONES).map(op => [op, (args = {}) => llamar(op, args)]));
}
