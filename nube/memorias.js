// Las memorias en la app en línea: verlas, buscarlas, corregirlas y borrarlas. Son de quien instaló la nube, así que solo las ve
// el administrador fijo (ADMIN), no los demás administradores ni las llaves personales.
import { falla } from '../notas/comun.js';

export const TIPOS = ['hecho', 'decision', 'tarea', 'nota', 'resumen', 'preferencia'];
const MAX_TEXTO = 200_000;
// Todas las palabras, y basta con el comienzo de cada una: se busca mientras se escribe.
const consultaDe = q => (String(q ?? '').slice(0, 300).match(/[\p{L}\p{N}_]+/gu) || []).slice(0, 15).map(p => `"${p}"*`).join(' AND ');

export function memoriasPara(ad, persona) {
  const exigir = () => { if (!persona.fijo) falla(403, 'Las memorias solo las ve el administrador principal'); };
  const deId = id => (Number.isSafeInteger(id) && id > 0 ? id : falla(400, 'Falta la memoria'));
  return {
    async listar({ consulta, proyecto, tipo, limite }) {
      exigir();
      const n = Math.min(Math.max(Number(limite) || 50, 1), 500), q = consultaDe(consulta), donde = [], args = [];
      if (q) { donde.push('id IN (SELECT rowid FROM memorias_fts WHERE memorias_fts MATCH ?)'); args.push(q); }
      else if (String(consulta ?? '').trim()) return { memorias: [], hayMas: false, proyectos: [] };
      if (proyecto != null) { donde.push('proyecto = ?'); args.push(proyecto); }
      if (tipo) { donde.push('tipo = ?'); args.push(tipo); }
      const [filas, proyectos] = await Promise.all([
        ad.todos(`SELECT id, proyecto, tipo, creado, tags, texto FROM memorias_datos ${donde.length ? `WHERE ${donde.join(' AND ')}` : ''}
          ORDER BY creado DESC, id DESC LIMIT ?`, [...args, n + 1]),
        ad.todos('SELECT proyecto AS id, COUNT(*) AS n FROM memorias_datos GROUP BY proyecto ORDER BY proyecto'),
      ]);
      return { memorias: filas.slice(0, n), hayMas: filas.length > n, proyectos };
    },
    // `previo` es el texto que se estaba corrigiendo: si cambió mientras tanto, no se pisa.
    async corregir({ id, texto, tipo, tags = '', previo }) {
      exigir();
      deId(id);
      if (typeof texto !== 'string' || !texto.trim()) falla(400, 'La memoria no puede quedar vacía');
      if (typeof tags !== 'string' || texto.length + tags.length > MAX_TEXTO) falla(413, 'La memoria es demasiado larga');
      if (!TIPOS.includes(tipo)) falla(400, 'El tipo no es válido');
      const [{ filas }] = await ad.lote([{ sql: 'UPDATE memorias_datos SET texto = ?, tipo = ?, tags = ? WHERE id = ? AND texto = ? RETURNING id', args: [texto.trim(), tipo, tags.trim(), id, String(previo ?? '')] }]);
      if (!filas.length) falla(409, 'La memoria cambió o se borró desde que la abriste');
      return { id };
    },
    async borrar({ id }) {
      exigir();
      const [{ filas }] = await ad.lote([{ sql: 'DELETE FROM memorias_datos WHERE id = ? RETURNING id', args: [deId(id)] }]);
      if (!filas.length) falla(404, 'Esa memoria ya no existe');
      return { id };
    },
  };
}
