// Importa transcripts JSONL de Claude Code al historial, de forma incremental.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { hash } from './db.js';
import { infoProyecto } from './proyecto.js';

const MAX = 4000;
const corto = (s, n = MAX) => (s.length > n ? s.slice(0, n) + ' …[truncado]' : s);

// Resumen de una llamada a herramienta: nombre + lo más descriptivo de su input.
function resumenHerramienta(b) {
  const i = b.input || {};
  const detalle = i.description || i.file_path || i.command || i.pattern || i.query || i.url || i.prompt || '';
  return `[${b.name}] ${corto(String(detalle), 300)}`;
}

// Extrae el texto útil de una línea del transcript; null si no aporta (thinking, tool_result, meta…).
export function extraer(o) {
  if (o.isMeta || o.isSidechain) return null;
  const c = o.message?.content;
  if (o.type === 'user') {
    if (typeof c === 'string') return { rol: 'user', texto: c };
    if (Array.isArray(c)) {
      const t = c.filter(b => b.type === 'text').map(b => b.text).join('\n');
      return t ? { rol: 'user', texto: t } : null;
    }
  }
  if (o.type === 'assistant' && Array.isArray(c)) {
    const partes = c.map(b => b.type === 'text' ? b.text : b.type === 'tool_use' ? resumenHerramienta(b) : '')
                    .filter(Boolean);
    return partes.length ? { rol: 'assistant', texto: partes.join('\n') } : null;
  }
  return null;
}

// Lee solo los bytes nuevos desde la última importación (en sesiones largas el transcript pesa varios MB).
// La última línea puede estar a medio escribir: solo se procesan las terminadas en \n.
function leerDesde(archivo, desde) {
  const fd = openSync(archivo, 'r');
  try {
    const tam = fstatSync(fd).size;
    if (tam < desde) desde = 0; // el archivo se reescribió: se relee entero (las claves evitan duplicados)
    const buf = Buffer.alloc(tam - desde);
    let leidos = 0;
    while (leidos < buf.length) {
      const n = readSync(fd, buf, leidos, buf.length - leidos, desde + leidos);
      if (!n) break;
      leidos += n;
    }
    const fin = buf.subarray(0, leidos).lastIndexOf(0x0a) + 1;
    return { desde, buf: buf.subarray(0, fin), fin: desde + fin };
  } finally { closeSync(fd); }
}

// v0.3 guardaba el avance en líneas: se convierte a bytes una sola vez.
function bytesDeLineas(archivo, lineas) {
  const { buf } = leerDesde(archivo, 0);
  let pos = 0;
  for (let i = 0; i < lineas; i++) {
    const s = buf.indexOf(0x0a, pos);
    if (s < 0) break;
    pos = s + 1;
  }
  return pos;
}

// Importa las líneas nuevas de `archivo` al almacén. Devuelve cuántos mensajes agregó.
export async function importarTranscript(almacen, archivo) {
  const { db } = almacen;
  const fila = db.prepare('SELECT lineas, bytes FROM importaciones WHERE archivo = ?').get(archivo);
  let lectura, previo;
  try {
    previo = fila?.bytes ?? (fila?.lineas ? bytesDeLineas(archivo, fila.lineas) : 0);
    lectura = leerDesde(archivo, previo);
  } catch { return 0; }
  if (!lectura.buf.length) return 0;

  const mensajes = [];
  let pos = 0;
  for (const linea of lectura.buf.toString('utf8').split('\n')) {
    const offset = lectura.desde + pos;
    pos += Buffer.byteLength(linea) + 1;
    if (!linea) continue;
    let o; try { o = JSON.parse(linea); } catch { continue; }
    const m = extraer(o);
    if (!m || !m.texto.trim()) continue;
    mensajes.push({
      clave: o.uuid || hash(archivo, offset), p: infoProyecto(o.cwd),
      sesion: o.sessionId || '', rol: m.rol, ts: o.timestamp || '', texto: corto(m.texto),
    });
  }
  const n = await almacen.agregarMensajes(mensajes);
  // Otro proceso pudo avanzar más mientras tanto: el avance no retrocede, salvo que el archivo se haya reescrito.
  const nuevo = lectura.desde < previo ? 'excluded.bytes' : 'max(coalesce(bytes, 0), excluded.bytes)';
  // lineas se da explícito: en las bases que vienen de v0.3 la columna es NOT NULL sin valor por defecto.
  db.prepare(`INSERT INTO importaciones (archivo, lineas, bytes) VALUES (?, 0, ?)
              ON CONFLICT(archivo) DO UPDATE SET bytes = ${nuevo}`).run(archivo, lectura.fin);
  return n;
}
