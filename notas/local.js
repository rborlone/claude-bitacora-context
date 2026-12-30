// Las notas de este equipo: la carpeta, su índice para bitacora_buscar y la sincronización. Lo usan la app (notas.js) y
// las herramientas de Claude (claude.js), que pueden estar abiertas a la vez.
import { spawn } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { DIR, escribirJson, leerJson } from '../config.js';
import { indexarFuente, listarFuentes } from '../documentos.js';
import { clienteNube } from '../nube.js';
import { filtrarSecretos } from '../secretos.js';
import { abrirBoveda } from './boveda.js';
import { accesoNotas } from './en-linea.js';
import { crearSincronizador } from './sincronizar.js';

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
export const carpetaNotas = (config, ruta) => resolve((ruta || config.notas || join(homedir(), 'Bitacora')).replace(/^~(?=\/|$)/, homedir()));

export function abrirNotas({ db, config, carpeta = carpetaNotas(config), opcionesNube }) {
  const boveda = abrirBoveda(carpeta), acceso = accesoNotas(config);
  // La carpeta queda como fuente de la bitácora, para que bitacora_buscar también encuentre las notas.
  // Si se cruza con otra fuente ya registrada, se deja esa: indexar los mismos archivos dos veces las pisaría.
  const dentro = (a, b) => a.startsWith(b + sep);
  const cruzada = listarFuentes(db).find(f => dentro(f.ruta, boveda.raiz) || dentro(boveda.raiz, f.ruta));
  return {
    boveda, cruzada,
    reindexar() { if (!cruzada) indexarFuente(db, boveda.raiz); },
    sincronizar: config.notasNube && acceso.url && acceso.token
      ? crearSincronizador({
        db, boveda, nube: clienteNube({ ...acceso, ...opcionesNube }), tieneSecretos: t => config.notasFiltrarSecretos && filtrarSecretos(t) !== t,
      })
      : null,
  };
}

export function abrirEnNavegador(url) {
  const [cmd, ...a] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['explorer', url] : ['xdg-open', url];
  spawn(cmd, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

// --- la app abierta --- Su dirección lleva el token de la ejecución: el archivo solo lo puede leer el usuario.
const RUTA_APP = join(DIR, 'notas-app.json');
export const anotarApp = datos => escribirJson(RUTA_APP, { ...datos, pid: process.pid, version: VERSION }, true);
export function olvidarApp() { if (leerJson(RUTA_APP)?.pid === process.pid) rmSync(RUTA_APP, { force: true }); }
// { url, raiz, pid, version } si está respondiendo; null si no. Así nunca se cierra un proceso ajeno que haya heredado el número.
export async function appAbierta() {
  const app = leerJson(RUTA_APP);
  if (!app?.url) return null;
  try {
    const u = new URL(app.url);
    const r = await fetch(`${u.origin}/api/revision`, { headers: { 'x-bitacora-token': u.hash.replace('#token=', '') }, signal: AbortSignal.timeout(3000) });
    return r.ok ? app : null;
  } catch { return null; }
}
export async function cerrarApp() {
  const app = await appAbierta();
  if (!app) return false;
  process.kill(app.pid, 'SIGTERM');
  for (let i = 0; i < 30 && await appAbierta(); i++) await new Promise(ok => setTimeout(ok, 100));
  return true;
}
