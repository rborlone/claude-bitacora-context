// Operaciones sobre memorias e historial, comunes a la base local (node:sqlite) y a la nube (Cloudflare D1).
// Cada operación recibe un adaptador `ad` con:
//   todos(sql, args) → filas · lote([{ sql, args }]) → [{ filas }] en una transacción.
// Sin dependencias de Node: el Worker de la nube importa este archivo tal cual.
import { consultaFts } from './consulta.js';

const FTS = "tokenize = 'unicode61 remove_diacritics 2'";

// Tablas de datos con clave única (para insertar sin duplicar al reintentar o al mover entre local y nube)
// y un índice FTS5 de contenido externo que mantienen los triggers.
export const ESQUEMA = [
  `CREATE TABLE IF NOT EXISTS memorias_datos (
    id INTEGER PRIMARY KEY, clave TEXT NOT NULL UNIQUE, proyecto TEXT NOT NULL DEFAULT '',
    tipo TEXT NOT NULL DEFAULT 'nota', creado TEXT NOT NULL, tags TEXT NOT NULL DEFAULT '', texto TEXT NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS memorias_proyecto ON memorias_datos (proyecto, creado)',
  `CREATE VIRTUAL TABLE IF NOT EXISTS memorias_fts USING fts5(texto, tags, content = 'memorias_datos', content_rowid = 'id', ${FTS})`,
  `CREATE TRIGGER IF NOT EXISTS memorias_ai AFTER INSERT ON memorias_datos BEGIN
    INSERT INTO memorias_fts (rowid, texto, tags) VALUES (new.id, new.texto, new.tags); END`,
  `CREATE TRIGGER IF NOT EXISTS memorias_ad AFTER DELETE ON memorias_datos BEGIN
    INSERT INTO memorias_fts (memorias_fts, rowid, texto, tags) VALUES ('delete', old.id, old.texto, old.tags); END`,
  // El índice solo cambia si cambia el texto: renombrar un proyecto no lo toca (v0.4 usaba memorias_au/mensajes_au).
  'DROP TRIGGER IF EXISTS memorias_au',
  `CREATE TRIGGER IF NOT EXISTS memorias_au_texto AFTER UPDATE OF texto, tags ON memorias_datos BEGIN
    INSERT INTO memorias_fts (memorias_fts, rowid, texto, tags) VALUES ('delete', old.id, old.texto, old.tags);
    INSERT INTO memorias_fts (rowid, texto, tags) VALUES (new.id, new.texto, new.tags); END`,

  `CREATE TABLE IF NOT EXISTS mensajes_datos (
    id INTEGER PRIMARY KEY, clave TEXT NOT NULL UNIQUE, proyecto TEXT NOT NULL DEFAULT '',
    sesion TEXT NOT NULL DEFAULT '', rol TEXT NOT NULL, ts TEXT NOT NULL DEFAULT '', texto TEXT NOT NULL)`,
  'CREATE INDEX IF NOT EXISTS mensajes_proyecto ON mensajes_datos (proyecto)',
  `CREATE VIRTUAL TABLE IF NOT EXISTS mensajes_fts USING fts5(texto, content = 'mensajes_datos', content_rowid = 'id', ${FTS})`,
  `CREATE TRIGGER IF NOT EXISTS mensajes_ai AFTER INSERT ON mensajes_datos BEGIN
    INSERT INTO mensajes_fts (rowid, texto) VALUES (new.id, new.texto); END`,
  `CREATE TRIGGER IF NOT EXISTS mensajes_ad AFTER DELETE ON mensajes_datos BEGIN
    INSERT INTO mensajes_fts (mensajes_fts, rowid, texto) VALUES ('delete', old.id, old.texto); END`,
  'DROP TRIGGER IF EXISTS mensajes_au',
  `CREATE TRIGGER IF NOT EXISTS mensajes_au_texto AFTER UPDATE OF texto ON mensajes_datos BEGIN
    INSERT INTO mensajes_fts (mensajes_fts, rowid, texto) VALUES ('delete', old.id, old.texto);
    INSERT INTO mensajes_fts (rowid, texto) VALUES (new.id, new.texto); END`,

  // Proyectos que viven en la nube (solo se usa en D1; la base local la tiene vacía).
  `CREATE TABLE IF NOT EXISTS proyectos (
    id TEXT PRIMARY KEY, filtrar_secretos INTEGER NOT NULL DEFAULT 1, actualizado TEXT NOT NULL)`,
];

const COLUMNAS = {
  memorias: ['clave', 'proyecto', 'tipo', 'creado', 'tags', 'texto'],
  mensajes: ['clave', 'proyecto', 'sesion', 'rol', 'ts', 'texto'],
};
// D1 admite hasta 100 parámetros por sentencia: 16 filas × 6 columnas.
const FILAS_POR_SENTENCIA = 16;

function sentenciasInsertar(tabla, filas) {
  const cols = COLUMNAS[tabla];
  const sentencias = [];
  for (let i = 0; i < filas.length; i += FILAS_POR_SENTENCIA) {
    const trozo = filas.slice(i, i + FILAS_POR_SENTENCIA);
    sentencias.push({
      sql: `INSERT INTO ${tabla}_datos (${cols.join(', ')}) VALUES ${trozo.map(() => `(${cols.map(() => '?').join(', ')})`).join(', ')}
            ON CONFLICT (clave) DO NOTHING RETURNING id`,
      args: trozo.flatMap(f => cols.map(c => f[c] ?? '')),
    });
  }
  return sentencias;
}

// Las filas afectadas se cuentan con RETURNING: en D1, `changes` incluye también lo que escriben los triggers del índice.
const contar = r => r.reduce((n, x) => n + x.filas.length, 0);

// Inserta filas de una tabla ('memorias' o 'mensajes'); las claves repetidas se ignoran. Devuelve cuántas entraron.
export async function insertar(ad, { tabla, filas }) {
  if (!COLUMNAS[tabla]) throw new Error(`Tabla desconocida: ${tabla}`);
  if (!filas?.length) return 0;
  return contar(await ad.lote(sentenciasInsertar(tabla, filas)));
}

// Guarda una memoria y devuelve su id (el existente, si la clave ya estaba).
export async function guardar(ad, fila) {
  const r = await ad.lote([...sentenciasInsertar('memorias', [fila]),
    { sql: 'SELECT id FROM memorias_datos WHERE clave = ?', args: [fila.clave] }]);
  return r.at(-1).filas[0].id;
}

export async function buscar(ad, { consulta, proyecto, limite = 10, incluirHistorial = true }) {
  const q = consultaFts(consulta);
  if (!q) return { memorias: [], mensajes: [] };
  const filtro = proyecto != null ? 'AND d.proyecto = ?' : '';
  const args = proyecto != null ? [q, proyecto, limite] : [q, limite];
  const memorias = await ad.todos(`
    SELECT d.id, d.tipo, d.proyecto, d.creado, d.tags, d.texto, bm25(memorias_fts) AS rango
    FROM memorias_fts JOIN memorias_datos d ON d.id = memorias_fts.rowid
    WHERE memorias_fts MATCH ? ${filtro} ORDER BY rango LIMIT ?`, args);
  const mensajes = incluirHistorial ? await ad.todos(`
    SELECT d.id, d.rol, d.sesion, d.proyecto, d.ts, bm25(mensajes_fts) AS rango,
           snippet(mensajes_fts, 0, '«', '»', ' … ', 40) AS fragmento
    FROM mensajes_fts JOIN mensajes_datos d ON d.id = mensajes_fts.rowid
    WHERE mensajes_fts MATCH ? ${filtro} ORDER BY rango LIMIT ?`, args) : [];
  return { memorias, mensajes };
}

export async function recientes(ad, { proyecto, limite = 15 }) {
  const filtro = proyecto != null ? 'WHERE proyecto = ?' : '';
  return ad.todos(`SELECT id, tipo, proyecto, creado, tags, texto FROM memorias_datos ${filtro} ORDER BY creado DESC LIMIT ?`,
    proyecto != null ? [proyecto, limite] : [limite]);
}

export async function olvidar(ad, { id }) {
  return contar(await ad.lote([{ sql: 'DELETE FROM memorias_datos WHERE id = ? RETURNING id', args: [Number(id)] }]));
}

// Filas de un proyecto en orden de id, por páginas (para moverlas entre local y nube).
export async function exportar(ad, { tabla, proyecto, despues = 0, limite = 500 }) {
  if (!COLUMNAS[tabla]) throw new Error(`Tabla desconocida: ${tabla}`);
  return ad.todos(`SELECT id, ${COLUMNAS[tabla].join(', ')} FROM ${tabla}_datos WHERE proyecto = ? AND id > ? ORDER BY id LIMIT ?`,
    [proyecto, despues, limite]);
}

export async function borrarProyecto(ad, { proyecto, tablas = ['memorias', 'mensajes'] }) {
  return contar(await ad.lote(tablas.filter(t => COLUMNAS[t])
    .map(t => ({ sql: `DELETE FROM ${t}_datos WHERE proyecto = ? RETURNING id`, args: [proyecto] }))));
}

export async function proyectosConDatos(ad) {
  return (await ad.todos('SELECT proyecto FROM memorias_datos UNION SELECT proyecto FROM mensajes_datos')).map(f => f.proyecto);
}

export async function listarProyectos(ad) {
  return (await ad.todos('SELECT id, filtrar_secretos, actualizado FROM proyectos ORDER BY id'))
    .map(p => ({ ...p, filtrar_secretos: !!p.filtrar_secretos }));
}

export async function marcarProyecto(ad, { id, filtrar_secretos = true }) {
  await ad.lote([{ sql: `INSERT INTO proyectos (id, filtrar_secretos, actualizado) VALUES (?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET filtrar_secretos = excluded.filtrar_secretos, actualizado = excluded.actualizado`,
  args: [id, filtrar_secretos ? 1 : 0, new Date().toISOString()] }]);
}

export async function desmarcarProyecto(ad, { id }) {
  await ad.lote([{ sql: 'DELETE FROM proyectos WHERE id = ?', args: [id] }]);
}

// Cambia la identidad de un proyecto (p. ej. /Users/u/x → ~/x) en sus memorias, su historial y el registro de la nube.
// Si `hacia` ya existe, se juntan; en el registro queda el filtro de secretos más estricto. Devuelve las filas movidas.
export async function renombrarProyecto(ad, { desde, hacia }) {
  if (!desde || desde === hacia) return 0;
  const r = await ad.lote([
    { sql: 'UPDATE memorias_datos SET proyecto = ? WHERE proyecto = ? RETURNING id', args: [hacia, desde] },
    { sql: 'UPDATE mensajes_datos SET proyecto = ? WHERE proyecto = ? RETURNING id', args: [hacia, desde] },
    { sql: `INSERT INTO proyectos (id, filtrar_secretos, actualizado) SELECT ?, filtrar_secretos, ? FROM proyectos WHERE id = ?
      ON CONFLICT (id) DO UPDATE SET filtrar_secretos = MAX(filtrar_secretos, excluded.filtrar_secretos), actualizado = excluded.actualizado`,
    args: [hacia, new Date().toISOString(), desde] },
    { sql: 'DELETE FROM proyectos WHERE id = ?', args: [desde] },
  ]);
  return r[0].filas.length + r[1].filas.length;
}

// Operaciones que expone la nube; la base local ofrece las mismas con `operaciones(ad)`.
export const OPERACIONES = {
  insertar, guardar, buscar, recientes, olvidar, exportar, borrarProyecto, proyectosConDatos,
  listarProyectos, marcarProyecto, desmarcarProyecto, renombrarProyecto,
};

export function operaciones(ad) {
  return Object.fromEntries(Object.entries(OPERACIONES).map(([nombre, f]) => [nombre, (args = {}) => f(ad, args)]));
}
