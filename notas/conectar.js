// Conecta este equipo a las notas en línea con una llave personal. La llave se toma del portapapeles, para que no pase por la
// conversación ni por el historial de la terminal, y queda en la configuración, que solo puede leer el usuario.
import { execFileSync } from 'node:child_process';
import { RUTA_CONFIG, escribirJson, leerJson } from '../config.js';
import { clienteNube } from '../nube.js';

const LECTORES = {
  darwin: [['pbpaste']], win32: [['powershell', '-NoProfile', '-Command', 'Get-Clipboard']],
  linux: [['wl-paste', '-n'], ['xclip', '-o', '-selection', 'clipboard'], ['xsel', '-ob']],
};
function portapapeles() {
  for (const [cmd, ...args] of LECTORES[process.platform] ?? LECTORES.linux) {
    try { return execFileSync(cmd, args, { encoding: 'utf8', timeout: 5000, maxBuffer: 1 << 20, stdio: ['ignore', 'pipe', 'ignore'] }); } catch {}
  }
  return '';
}

// Lo copiado es "https://<app>/#bn_…": la dirección y la llave. Devuelve la dirección.
export async function conectar(copiado = portapapeles()) {
  const m = /^(https:\/\/[a-z0-9.-]+(?::\d+)?|http:\/\/127\.0\.0\.1:\d+)\/#(bn_[\w-]{43})$/i.exec(copiado.trim());
  if (!m) throw new Error('En el portapapeles no hay una llave de conexión. En la app de notas en línea abre tu perfil → "Conectar Claude", crea una llave y aprieta "Copiar llave"');
  const [, url, token] = m;
  try { await clienteNube({ url, token }).notasRevision(); }
  catch (e) { throw new Error(e.estado === 401 ? 'La llave no es válida o fue anulada. Crea otra en la app' : e.message); }
  escribirJson(RUTA_CONFIG, { ...leerJson(RUTA_CONFIG), url_notas: url, token_notas: token, notas_nube: true }, true);
  return url;
}
