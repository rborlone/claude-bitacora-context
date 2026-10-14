// Configuración de la bitácora: ~/.bitacora/config.json, sobrescribible con variables de entorno.
//   { "modo": "local" | "nube", "url": "https://bitacora.<cuenta>.workers.dev", "token": "…", "historial": "nube" | "local" }
// - modo: dónde viven los proyectos que no tienen un modo propio (por defecto "local").
// - historial: con "local", las conversaciones quedan siempre en la máquina y a la nube suben solo las memorias.
// El token nunca se imprime ni se devuelve a Claude.
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RUTA_DB } from './db.js';

export const DIR = dirname(RUTA_DB);
export const RUTA_CONFIG = process.env.BITACORA_CONFIG || join(DIR, 'config.json');
export const RUTA_REGISTRO = join(DIR, 'proyectos.json');

export function leerJson(ruta) {
  try { return JSON.parse(readFileSync(ruta, 'utf8')); } catch { return null; }
}

export function escribirJson(ruta, datos, privado = false) {
  writeFileSync(ruta, JSON.stringify(datos, null, 2) + '\n', { mode: privado ? 0o600 : 0o644 });
  if (privado) chmodSync(ruta, 0o600);
}

export function leerConfig(ruta = RUTA_CONFIG) {
  const c = leerJson(ruta) || {};
  const e = process.env;
  return {
    modo: (e.BITACORA_MODO || c.modo) === 'nube' ? 'nube' : 'local',
    url: (e.BITACORA_URL || c.url || '').replace(/\/+$/, ''),
    token: e.BITACORA_TOKEN || c.token || '',
    historial: (e.BITACORA_HISTORIAL || c.historial) === 'local' ? 'local' : 'nube',
  };
}
