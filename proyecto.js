// Identidad de un proyecto. Se usa el remote de git normalizado (github.com/usuario/repo), que es igual en todas las
// máquinas y en todos los worktrees; si el repo no tiene remote, la raíz del repositorio; fuera de git, la carpeta.
// Las carpetas dentro del home se guardan relativas a él (~/Proyectos/x), para que coincidan en macOS (/Users/…) y Linux (/home/…).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';

// Raíz del repositorio git que contiene `dir`, para que abrir Claude en una subcarpeta comparta la misma memoria.
const cacheRaices = new Map();
export function raizProyecto(dir) {
  if (!dir) return '';
  if (cacheRaices.has(dir)) return cacheRaices.get(dir);
  let raiz = resolve(dir);
  for (let d = raiz; ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) { raiz = d; break; }
    if (dirname(d) === d) break;
  }
  cacheRaices.set(dir, raiz);
  return raiz;
}

// git@github.com:u/r.git, ssh://git@github.com:22/u/r, https://user@dev.azure.com/o/p/_git/r → host/ruta, sin usuario ni .git.
export function normalizarRemote(url) {
  let u = String(url).trim();
  const scp = /^(?:[^@/]+@)?([^:/]+):(?!\/)(.+)$/.exec(u);
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = `ssh://${scp[1]}/${scp[2]}`;
  try {
    const p = new URL(u);
    const ruta = decodeURIComponent(p.pathname).replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
    return ruta ? `${p.hostname.toLowerCase()}/${ruta}` : '';
  } catch { return ''; }
}

// Lee el remote (origin o el primero) del .git/config del repo; en un worktree, .git es un archivo que apunta al repo común.
function remoteDe(raiz) {
  try {
    let git = join(raiz, '.git');
    if (statSync(git).isFile()) {
      git = resolve(raiz, /gitdir:\s*(.+)/.exec(readFileSync(git, 'utf8'))[1].trim());
      const comun = join(git, 'commondir');
      if (existsSync(comun)) git = resolve(git, readFileSync(comun, 'utf8').trim());
    }
    const remotes = {};
    let actual = null;
    for (const linea of readFileSync(join(git, 'config'), 'utf8').split('\n')) {
      const seccion = /^\s*\[\s*remote\s+"([^"]+)"\s*\]/.exec(linea);
      if (seccion) { actual = seccion[1]; continue; }
      if (/^\s*\[/.test(linea)) { actual = null; continue; }
      const url = actual && /^\s*url\s*=\s*(.+?)\s*$/.exec(linea);
      if (url && !remotes[actual]) remotes[actual] = url[1];
    }
    return remotes.origin || Object.values(remotes)[0] || '';
  } catch { return ''; }
}

// Ruta absoluta → identidad: relativa al home si está dentro de él.
export function idDeRuta(ruta, home = homedir()) {
  if (ruta === home) return '~';
  if (home && ruta.startsWith(home + sep)) return '~/' + ruta.slice(home.length + 1).split(sep).join('/');
  return ruta;
}

// Identidades guardadas por versiones anteriores con la ruta completa del home (/Users/u/x, /home/u/x) → ~/x.
// Devuelve la identidad sin cambios si no es de ese tipo.
export function normalizarIdLegado(id) {
  const m = /^\/(?:Users|home)\/[^/]+(\/.*)?$/.exec(id);
  return m ? '~' + (m[1] || '') : id;
}

// Identidad → carpeta en esta máquina (para leer su .bitacora.json), o '' si no es una ruta.
export function rutaDeId(id, home = homedir()) {
  if (id === '~') return home;
  if (id.startsWith('~/')) return join(home, id.slice(2));
  return id.startsWith('/') ? id : '';
}

// { id, raiz }: id identifica el proyecto en la base; raiz es la carpeta local (para buscar su .bitacora.json).
const cacheInfo = new Map();
export function infoProyecto(dir) {
  if (!dir) return { id: '', raiz: '' };
  if (cacheInfo.has(dir)) return cacheInfo.get(dir);
  const raiz = raizProyecto(dir);
  const info = { id: normalizarRemote(remoteDe(raiz)) || idDeRuta(raiz), raiz };
  cacheInfo.set(dir, info);
  return info;
}

// Lo que el usuario pasa como proyecto puede ser una ruta (se resuelve a su identidad) o una identidad ya hecha.
export function proyectoDesdeTexto(texto, base = process.cwd()) {
  const t = texto.replace(/^~(?=$|\/)/, homedir());
  if (/^[./]/.test(t) && existsSync(resolve(base, t))) return infoProyecto(resolve(base, t));
  const id = normalizarIdLegado(t);
  const ruta = rutaDeId(id);
  return { id, raiz: ruta && existsSync(ruta) ? ruta : '' };
}
