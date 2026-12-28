#!/usr/bin/env node
// Abre la app de notas en el navegador:  npm run notas [-- carpeta] [-- --no-abrir]
// Con "notas_nube": true en la configuración, sincroniza la carpeta con la nube mientras está abierta.
// La carpeta es, en orden: el argumento, BITACORA_NOTAS, "notas" en ~/.bitacora/config.json o ~/Bitacora.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { abrir } from './db.js';
import { leerConfig } from './config.js';
import { indexarFuente, listarFuentes } from './documentos.js';
import { clienteNube } from './nube.js';
import { filtrarSecretos } from './secretos.js';
import { abrirBoveda } from './notas/boveda.js';
import { iniciarServidor } from './notas/servidor.js';
import { crearSincronizador } from './notas/sincronizar.js';

const PUERTO = 4747;
const BIENVENIDA = `# Inicio

Tus notas son archivos markdown en esta carpeta.

- Escribe \`[[\` para enlazar otra nota, por ejemplo [[Mi primera nota]]. Si no existe, al hacer clic se crea.
- Usa etiquetas como #ideas para agrupar.
- **⌘K** (Ctrl+K) abre o crea una nota, y **⌘E** (Ctrl+E) cambia entre editar, dividir y leer.
`;

const args = process.argv.slice(2);
const config = leerConfig();
const carpeta = resolve((args.find(a => !a.startsWith('--')) || config.notas || join(homedir(), 'Bitacora')).replace(/^~(?=\/|$)/, homedir()));
const nueva = !existsSync(carpeta);
const boveda = abrirBoveda(carpeta);
if (nueva) boveda.crear({ ruta: 'Inicio.md', texto: BIENVENIDA });

// La carpeta queda como fuente de la bitácora, para que bitacora_buscar también encuentre las notas.
// Si se cruza con otra fuente ya registrada, se deja esa: indexar los mismos archivos dos veces las pisaría.
const db = abrir();
const dentro = (a, b) => a.startsWith(b + sep);
const cruzada = listarFuentes(db).find(f => dentro(f.ruta, boveda.raiz) || dentro(boveda.raiz, f.ruta));
let pendiente;
function reindexar() {
  clearTimeout(pendiente);
  pendiente = undefined;
  if (cruzada) return;
  try { indexarFuente(db, boveda.raiz); } catch (e) { console.error(`✗ índice: ${e.message}`); }
}
reindexar();

// Sincronización con la nube: al abrir, 3 s después de cada cambio y cada 20 s por si cambió algo en otro equipo.
const sincronizar = config.notasNube && config.url && config.token
  ? crearSincronizador({ db, boveda, nube: clienteNube(config), tieneSecretos: t => config.notasFiltrarSecretos && filtrarSecretos(t) !== t })
  : null;
let sincronia = sincronizar && { texto: 'Sincronizando…', avisos: [] };
let enCurso = false, ultimosAvisos = '';
async function sincronizarAhora(opciones) {
  if (!sincronizar || enCurso) return;
  enCurso = true;
  try {
    const r = await sincronizar(opciones);
    const hora = new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
    const avisos = r ? [...r.avisos, ...r.conflictos.map(c => `Había cambios en dos equipos. La versión de este quedó en "${c}"`)] : sincronia.avisos;
    sincronia = { texto: `Sincronizado a las ${hora}`, avisos };
    if (r && (r.bajadas || r.borradas || r.conflictos.length)) reindexar();
  } catch (e) { sincronia = { texto: 'Sin conexión con la nube: se sincroniza después', avisos: [e.message] }; }
  enCurso = false;
  const texto = sincronia.avisos.join('\n');
  if (texto && texto !== ultimosAvisos) console.log(`⚠ ${texto.replaceAll('\n', '\n⚠ ')}`);
  ultimosAvisos = texto;
}
if (config.notasNube && !sincronizar) console.log('⚠ "notas_nube" está activado, pero falta configurar la nube (npm run configurar).');
sincronizarAhora({ confirmarBorrados: args.includes('--confirmar-borrados') });
setInterval(sincronizarAhora, 20_000);

const { url, servidor } = await iniciarServidor({
  boveda, puerto: PUERTO, alCambiar: () => { clearTimeout(pendiente); pendiente = setTimeout(() => { reindexar(); sincronizarAhora(); }, 3000); },
  sincronia: () => sincronia,
});
console.log(`Notas: ${boveda.raiz}\nApp:   ${url}\nCtrl+C para cerrar.`);
if (cruzada) console.log(`(Se busca en la bitácora con la fuente "${cruzada.nombre}", que se actualiza al iniciar cada sesión.)`);

if (!args.includes('--no-abrir')) {
  const [cmd, ...a] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['explorer', url] : ['xdg-open', url];
  spawn(cmd, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
for (const s of ['SIGINT', 'SIGTERM']) {
  process.on(s, () => { if (pendiente) reindexar(); servidor.close(); process.exit(0); });
}
