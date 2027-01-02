// Las memorias en la app en línea: verlas, buscarlas, corregirlas y borrarlas. Son de quien instaló la nube, así que solo las ve
// el administrador fijo (ADMIN), no los demás administradores ni las llaves personales.
import { ESTADOS, MAX_FIJADAS, marcarMemoria } from '../motor.js';
import { falla } from '../notas/comun.js';
import { extraerEnlaces } from '../notas/web/enlaces.js';

// A qué proyecto de notas pertenece cada repositorio; cada uno está en un solo proyecto.
export const ESQUEMA_REPOS = [
  'CREATE TABLE IF NOT EXISTS proyectos_repos (repo TEXT PRIMARY KEY, proyecto TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS proyectos_repos_proyecto ON proyectos_repos (proyecto)',
];
// Para que la relación siga al proyecto cuando se renombra o se borra.
export const olvidarRepos = proyecto => ({ sql: 'DELETE FROM proyectos_repos WHERE proyecto = ?', args: [proyecto] });
export const moverRepos = (desde, hacia) => ({ sql: 'UPDATE proyectos_repos SET proyecto = ? WHERE proyecto = ?', args: [hacia, desde] });

export async function exigirProyecto(ad, proyecto) {
  if (typeof proyecto !== 'string' || !proyecto || proyecto.includes('/')) falla(400, 'Falta el proyecto');
  const [hay] = await ad.todos('SELECT 1 AS si FROM notas_archivos WHERE borrada = 0 AND (ruta = ? AND tipo = ? OR substr(ruta, 1, length(?)) = ?) LIMIT 1', [proyecto, 'carpeta', `${proyecto}/`, `${proyecto}/`]);
  if (!hay) falla(404, `No existe el proyecto: ${proyecto}`);
}

export const TIPOS = ['hecho', 'decision', 'tarea', 'nota', 'resumen', 'preferencia'];
const MAX_TEXTO = 200_000, MAX_GRAFO = 400;
// Qué memorias se piden: las vigentes (las que no están archivadas), las fijadas, las archivadas o todas.
const VISTAS = { vigentes: "e.estado IS NOT 'archivada'", fijada: "e.estado = 'fijada'", archivada: "e.estado = 'archivada'", todas: '1' };
// Todas las palabras, y basta con el comienzo de cada una: se busca mientras se escribe.
const consultaDe = q => (String(q ?? '').slice(0, 300).match(/[\p{L}\p{N}_]+/gu) || []).slice(0, 15).map(p => `"${p}"*`).join(' AND ');

export function memoriasPara(ad, persona) {
  const exigir = () => { if (!persona.fijo) falla(403, 'Las memorias solo las ve el administrador principal'); };
  const deId = id => (Number.isSafeInteger(id) && id > 0 ? id : falla(400, 'Falta la memoria'));
  return {
    // `proyecto` es un repositorio; `notas`, un proyecto de notas: las memorias de todos sus repositorios.
    async listar({ consulta, proyecto, notas, tipo, estado, limite }) {
      exigir();
      // "#n12", como las nombra Claude: esa memoria, sin importar los demás filtros.
      const [, unica] = /^\s*#n(\d{1,15})\s*$/i.exec(consulta ?? '') ?? [];
      if (unica) proyecto = notas = tipo = null, estado = 'todas';
      const vista = Object.hasOwn(VISTAS, estado || 'vigentes') ? VISTAS[estado || 'vigentes'] : falla(400, 'El estado no es válido');
      const n = Math.min(Math.max(Number(limite) || 50, 1), 500), q = unica ? '' : consultaDe(consulta), donde = [vista], args = [];
      if (unica) { donde.push('d.id = ?'); args.push(Number(unica)); }
      else if (q) { donde.push('d.id IN (SELECT rowid FROM memorias_fts WHERE memorias_fts MATCH ?)'); args.push(q); }
      else if (String(consulta ?? '').trim()) return { memorias: [], hayMas: false, proyectos: [] };
      if (proyecto != null) { donde.push('d.proyecto = ?'); args.push(proyecto); }
      if (notas) { donde.push('d.proyecto IN (SELECT repo FROM proyectos_repos WHERE proyecto = ?)'); args.push(notas); }
      if (tipo) { donde.push('d.tipo = ?'); args.push(tipo); }
      const [filas, proyectos] = await Promise.all([
        ad.todos(`SELECT d.id, d.proyecto, d.tipo, d.creado, d.tags, d.texto, e.estado FROM memorias_datos d LEFT JOIN memorias_estado e ON e.clave = d.clave
          WHERE ${donde.join(' AND ')} ORDER BY e.estado IS 'fijada' DESC, d.creado DESC, d.id DESC LIMIT ?`, [...args, n + 1]),
        ad.todos(`SELECT x.id, SUM(x.n) AS n, r.proyecto AS notas FROM (SELECT d.proyecto AS id, (${vista}) AS n FROM memorias_datos d LEFT JOIN memorias_estado e ON e.clave = d.clave UNION ALL SELECT repo, 0 FROM proyectos_repos) x
          LEFT JOIN proyectos_repos r ON r.repo = x.id GROUP BY x.id ORDER BY x.id`),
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
    async marcar({ id, estado = null }) {
      exigir();
      if (estado !== null && !ESTADOS.includes(estado)) falla(400, 'El estado no es válido');
      const r = await marcarMemoria(ad, { id: deId(id), estado });
      if (r === 'no existe') falla(404, 'Esa memoria ya no existe');
      if (r === 'lleno') falla(409, `Ese repositorio ya tiene ${MAX_FIJADAS} memorias fijadas. Suelta una primero.`);
      return { id };
    },
    // Para el grafo: las vigentes de los repositorios que tienen proyecto de notas, y las que mencionan una nota.
    async grafo() {
      exigir();
      const filas = await ad.todos(`SELECT d.id, d.proyecto, d.tipo, d.creado, d.texto, e.estado, r.proyecto AS notas FROM memorias_datos d
        LEFT JOIN memorias_estado e ON e.clave = d.clave LEFT JOIN proyectos_repos r ON r.repo = d.proyecto
        WHERE ${VISTAS.vigentes} AND (r.repo IS NOT NULL OR instr(d.texto, '[[') > 0) ORDER BY e.estado IS 'fijada' DESC, d.creado DESC LIMIT ?`, [MAX_GRAFO + 1]);
      return {
        hayMas: filas.length > MAX_GRAFO,
        memorias: filas.slice(0, MAX_GRAFO).map(({ texto, ...m }) => ({ ...m, texto: texto.slice(0, 200), enlaces: extraerEnlaces(texto).filter(x => x.tipo === 'wiki').map(x => x.destino) })),
      };
    },
    // Deja en un proyecto de notas exactamente estos repositorios; los que estaban en otro proyecto se cambian a este.
    async asignar({ proyecto, repos }) {
      exigir();
      if (!Array.isArray(repos) || repos.length > 1000 || repos.some(r => typeof r !== 'string' || r.length > 1000)) falla(400, 'La lista de repositorios no es válida');
      await exigirProyecto(ad, proyecto);
      await ad.lote([olvidarRepos(proyecto), {
        sql: 'INSERT INTO proyectos_repos (repo, proyecto) SELECT DISTINCT value, ? FROM json_each(?) WHERE true ON CONFLICT (repo) DO UPDATE SET proyecto = excluded.proyecto',
        args: [proyecto, JSON.stringify(repos)],
      }]);
      return { proyecto };
    },
    async borrar({ id }) {
      exigir();
      const [{ filas }] = await ad.lote([{ sql: 'DELETE FROM memorias_datos WHERE id = ? RETURNING id', args: [deId(id)] }]);
      if (!filas.length) falla(404, 'Esa memoria ya no existe');
      return { id };
    },
  };
}
