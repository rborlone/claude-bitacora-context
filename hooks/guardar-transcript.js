#!/usr/bin/env node
// Hooks Stop / PreCompact / SessionEnd: copia al almacén (local o nube, según el proyecto) las líneas nuevas del transcript.
// Nunca debe romper la sesión: cualquier error se ignora en silencio (sin conexión, la próxima importación se pone al día).
import { abrirAlmacen } from '../almacen.js';
import { importarTranscript } from '../transcript.js';
import { leerEntrada } from './leer-entrada.js';

try {
  const { transcript_path } = leerEntrada();
  if (transcript_path) await importarTranscript(abrirAlmacen({ opcionesNube: { espera: 7000, reintentos: 0 } }), transcript_path);
} catch {}
