#!/usr/bin/env node
// Abre la app de notas en el navegador:  npm run notas [-- carpeta] [-- --no-abrir | --cerrar | --conectar]
// Si ya está abierta con la misma carpeta, solo vuelve a mostrarla.
// Con "notas_nube": true en la configuración, sincroniza la carpeta con la nube mientras está abierta.
// La carpeta es, en orden: el argumento, BITACORA_NOTAS, "notas" en ~/.bitacora/config.json o ~/Bitacora.
import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { abrir } from './db.js';
import { leerConfig } from './config.js';
import { VERSION, abrirNotas, anotarApp, appAbierta, carpetaNotas, cerrarApp, olvidarApp } from './notas/local.js';
import { conectar } from './notas/conectar.js';
import { iniciarServidor } from './notas/servidor.js';

const PUERTO = 4747;
const BIENVENIDA = `# Inicio

Tus notas son archivos markdown en esta carpeta.

- Escribe \`[[\` para enlazar otra nota, por ejemplo [[Mi primera nota]]. Si no existe, al hacer clic se crea.
- Usa etiquetas como #ideas para agrupar.
- **⌘K** (Ctrl+K) abre o crea una nota, y **⌘E** (Ctrl+E) cambia entre editar, dividir y leer.
`;

const args = process.argv.slice(2);
if (args.includes('--conectar')) { // con la llave personal copiada desde la app en línea
  try { console.log(`Este equipo quedó conectado a ${await conectar()}`); }
  catch (e) { console.error(`✗ ${e.message}`); process.exit(1); }
  await cerrarApp(); // para que use la llave nueva
}
const config = leerConfig();
const carpeta = carpetaNotas(config, args.find(a => !a.startsWith('--')));
const mostrar = url => {
  if (args.includes('--no-abrir')) return;
  const [cmd, ...a] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['explorer', url] : ['xdg-open', url];
  spawn(cmd, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
};
if (args.includes('--cerrar')) {
  console.log(await cerrarApp() ? 'La app de notas se cerró.' : 'La app de notas no estaba abierta.');
  process.exit(0);
}
const nueva = !existsSync(carpeta);
const abierta = await appAbierta();
if (abierta && !nueva && abierta.raiz === realpathSync(carpeta)) {
  if (abierta.version === VERSION && !args.includes('--confirmar-borrados')) {
    console.log(`La app ya estaba abierta: ${abierta.url}`);
    mostrar(abierta.url);
    process.exit(0);
  }
  await cerrarApp(); // es de otra versión, o hay que sincronizar con otra opción
}
const db = abrir();
const { boveda, cruzada, sincronizar, reindexar: indexar } = abrirNotas({ db, config, carpeta });
if (nueva) boveda.crear({ ruta: 'Inicio.md', texto: BIENVENIDA });

let pendiente;
function reindexar() {
  clearTimeout(pendiente);
  pendiente = undefined;
  try { indexar(); } catch (e) { console.error(`✗ índice: ${e.message}`); }
}
reindexar();

// Sincronización con la nube: al abrir, 3 s después de cada cambio y cada 20 s por si cambió algo en otro equipo.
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
  } catch (e) { sincronia = { texto: e.red ? 'Sin conexión con la nube: se sincroniza después' : 'No se pudo sincronizar', avisos: [e.message] }; }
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
anotarApp({ url, raiz: boveda.raiz });
console.log(`Notas: ${boveda.raiz}\nApp:   ${url}\nCtrl+C para cerrar.`);
if (cruzada) console.log(`(Se busca en la bitácora con la fuente "${cruzada.nombre}", que se actualiza al iniciar cada sesión.)`);

mostrar(url);
for (const s of ['SIGINT', 'SIGTERM']) {
  process.on(s, () => { if (pendiente) reindexar(); olvidarApp(); servidor.close(); process.exit(0); });
}
