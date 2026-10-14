// Base local de la bitácora (SQLite + FTS5, incluido en Node >= 22.13).
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { consultaFts } from './consulta.js';
import { ESQUEMA } from './motor.js';
import { infoProyecto } from './proyecto.js';

export { consultaFts } from './consulta.js';
export { raizProyecto, infoProyecto } from './proyecto.js';

export const RUTA_DB = process.env.BITACORA_DB || join(homedir(), '.bitacora', 'bitacora.db');

export function abrir(ruta = RUTA_DB) {
  if (ruta !== ':memory:') mkdirSync(dirname(ruta), { recursive: true });
  const db = new DatabaseSync(ruta);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    -- Hasta qué byte se importó cada transcript (importación incremental).
    CREATE TABLE IF NOT EXISTS importaciones (
      archivo TEXT PRIMARY KEY,
      lineas  INTEGER NOT NULL DEFAULT 0,
      bytes   INTEGER
    );

    -- Documentación en markdown (wikis, docs, ADRs), troceada por sección. Siempre local.
    CREATE VIRTUAL TABLE IF NOT EXISTS documentos USING fts5(
      texto, titulo,
      ruta UNINDEXED, fuente UNINDEXED,
      tokenize = 'unicode61 remove_diacritics 2'
    );

    -- Carpetas o archivos de markdown registrados para reindexar solos.
    CREATE TABLE IF NOT EXISTS fuentes (
      ruta      TEXT PRIMARY KEY,
      nombre    TEXT NOT NULL,
      indexado  TEXT
    );

    -- Estado de cada archivo indexado, para reindexar solo lo que cambió.
    CREATE TABLE IF NOT EXISTS docs_archivos (
      ruta       TEXT PRIMARY KEY,
      fuente     TEXT NOT NULL,
      mtime      REAL NOT NULL,
      fragmentos INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS estado (
      clave TEXT PRIMARY KEY,
      valor TEXT
    );
  `);
  for (const sql of ESQUEMA) db.exec(sql);
  migrar(db);
  return db;
}

// Adaptador de node:sqlite para las operaciones de motor.js.
export function adaptador(db) {
  const lee = sql => /^\s*(SELECT|WITH)\b|\bRETURNING\b/i.test(sql);
  return {
    async todos(sql, args = []) { return db.prepare(sql).all(...args); },
    async lote(sentencias) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const r = sentencias.map(({ sql, args = [] }) => {
          const st = db.prepare(sql);
          if (lee(sql)) return { filas: st.all(...args) };
          st.run(...args);
          return { filas: [] };
        });
        db.exec('COMMIT');
        return r;
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
}

export const hash = (...partes) => createHash('sha1').update(partes.join('\u0000')).digest('hex');

// v0.3 guardaba memorias y mensajes en tablas FTS5 sin clave y con la ruta del proyecto. Se pasan a las tablas nuevas
// (conservando los ids de las memorias) y la ruta se cambia por la identidad del proyecto. Es idempotente: si una
// versión antigua del plugin vuelve a crear las tablas viejas, la siguiente apertura las vuelve a migrar.
function migrar(db) {
  const existe = t => db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t);
  if (!db.prepare('PRAGMA table_info(importaciones)').all().some(c => c.name === 'bytes')) {
    db.exec('ALTER TABLE importaciones ADD COLUMN bytes INTEGER');
  }
  if (!existe('memorias') && !existe('mensajes')) return;

  const ids = new Map();
  const id = p => {
    if (!ids.has(p)) ids.set(p, p.startsWith('/') ? infoProyecto(p).id : p);
    return ids.get(p);
  };
  db.exec('BEGIN IMMEDIATE');
  try {
    if (existe('memorias')) {
      const ins = db.prepare(`INSERT INTO memorias_datos (id, clave, proyecto, tipo, creado, tags, texto)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`);
      for (const m of db.prepare('SELECT rowid, * FROM memorias').iterate()) {
        const libre = !db.prepare('SELECT 1 FROM memorias_datos WHERE id = ?').get(m.rowid);
        ins.run(libre ? m.rowid : null, hash('memoria', m.proyecto, m.creado, m.texto), id(m.proyecto),
          m.tipo || 'nota', m.creado || '', m.tags || '', m.texto);
      }
      db.exec('DROP TABLE memorias');
    }
    if (existe('mensajes')) {
      const ins = db.prepare(`INSERT INTO mensajes_datos (clave, proyecto, sesion, rol, ts, texto)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`);
      for (const m of db.prepare('SELECT * FROM mensajes').iterate()) {
        ins.run(hash('mensaje', m.sesion, m.ts, m.rol, m.texto), id(m.proyecto), m.sesion || '', m.rol, m.ts || '', m.texto);
      }
      db.exec('DROP TABLE mensajes');
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// Los documentos no se filtran por proyecto: una wiki suele servir a varios repos. El título pesa más que el cuerpo.
export function buscarDocumentos(db, { consulta, limite = 10 }) {
  const q = consultaFts(consulta);
  if (!q) return [];
  return db.prepare(`
    SELECT x.*, f.nombre FROM (
      SELECT rowid AS id, titulo, ruta, fuente, bm25(documentos, 1.0, 3.0) AS rango,
             snippet(documentos, 0, '«', '»', ' … ', 40) AS fragmento
      FROM documentos WHERE documentos MATCH ? ORDER BY rango LIMIT ?
    ) x LEFT JOIN fuentes f ON f.ruta = x.fuente ORDER BY x.rango`).all(q, limite);
}
