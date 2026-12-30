// Configuración de la bitácora: ~/.bitacora/config.json, sobrescribible con variables de entorno.
//   { "modo": "local" | "nube", "url": "https://bitacora.<cuenta>.workers.dev", "token": "…", "historial": "nube" | "local" }
// - modo: dónde viven los proyectos que no tienen un modo propio (por defecto "local").
// - historial: con "local", las conversaciones quedan siempre en la máquina y a la nube suben solo las memorias.
// - notas: carpeta de la app de notas (por defecto ~/Bitacora).
// - notas_nube: con true, la carpeta de notas se sincroniza con la nube; con false, las notas quedan solo en este equipo. Sin definir,
//   Claude usa las notas en línea si el modo es "nube", y la carpeta no se sube.
// - notas_filtrar_secretos: con false, también sube las notas que parecen tener contraseñas o claves.
// - url_notas y token_notas: la llave personal de las notas en línea (la escribe notas/conectar.js). Si están, se usan para las
//   notas en vez de url y token.
// Los tokens nunca se imprimen ni se devuelven a Claude.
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
    urlNotas: (c.url_notas || '').replace(/\/+$/, ''),
    tokenNotas: c.token_notas || '',
    notasNube: c.notas_nube === true,
    notasLocales: c.notas_nube === false,
    notasFiltrarSecretos: c.notas_filtrar_secretos !== false,
    notas: e.BITACORA_NOTAS || c.notas || '',
    historial: (e.BITACORA_HISTORIAL || c.historial) === 'local' ? 'local' : 'nube',
  };
}
