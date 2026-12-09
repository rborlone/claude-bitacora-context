#!/usr/bin/env node
// Importa los transcripts de ~/.claude/projects y reindexa la documentación registrada (incremental: se puede repetir).
// Solo revisa los archivos modificados desde la última ejecución; con --todo, los revisa todos.
// Con la nube configurada, antes trae la lista de proyectos que viven allí y sube lo que quedó pendiente en local.
import { readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { RUTA_DB } from './db.js';
import { abrirAlmacen } from './almacen.js';
import { importarTranscript } from './transcript.js';
import { reindexarTodo } from './documentos.js';

const todo = process.argv.includes('--todo');
const raiz = process.argv.slice(2).find(a => !a.startsWith('--')) || join(homedir(), '.claude', 'projects');
const almacen = abrirAlmacen();
const { db } = almacen;
const inicio = Date.now();
// Margen de 1 minuto por si un archivo se escribió mientras corría la importación anterior.
const desde = todo ? 0 : Number(db.prepare("SELECT valor FROM estado WHERE clave = 'ultima_importacion'").get()?.valor ?? 0) - 60_000;

try {
  for (const c of await almacen.normalizarIdentidades()) console.log(`${c.donde}: ${c.desde} → ${c.hacia} (${c.filas} filas)`);
} catch (e) { console.log(`✗ identidades: ${e.message}`); }
if (almacen.nube) {
  try {
    await almacen.refrescarRegistro();
    const n = await almacen.migrarPendientes();
    if (n) console.log(`${n} filas pendientes subidas a la nube`);
  } catch (e) { console.log(`✗ nube: ${e.message}`); }
}

let archivos = 0, mensajes = 0, fallidos = 0;
for (const dir of readdirSync(raiz, { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  for (const f of readdirSync(join(raiz, dir.name))) {
    if (!f.endsWith('.jsonl')) continue;
    const ruta = join(raiz, dir.name, f);
    if (statSync(ruta).mtimeMs < desde) continue;
    try { mensajes += await importarTranscript(almacen, ruta); } catch { fallidos++; }
    archivos++;
  }
}
// Si algún archivo falló (p. ej. sin conexión con la nube), la próxima ejecución vuelve a revisar desde la misma fecha.
if (!fallidos) {
  db.prepare("INSERT INTO estado (clave, valor) VALUES ('ultima_importacion', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor")
    .run(String(inicio));
}
console.log(`${archivos} transcripts revisados, ${mensajes} mensajes nuevos${fallidos ? `, ${fallidos} con error (se reintentan)` : ''} → ${RUTA_DB}`);

// También pone al día la documentación de las fuentes registradas (solo lo que cambió).
for (const r of reindexarTodo(db)) {
  console.log(r.error ? `✗ ${r.fuente}: ${r.error}` : `${r.nombre}: ${r.actualizados} archivos reindexados, ${r.eliminados} quitados`);
}
