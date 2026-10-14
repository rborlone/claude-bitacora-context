#!/usr/bin/env node
// Configura el modo nube: crea la base D1, despliega el Worker, genera el token y escribe ~/.bitacora/config.json.
// Antes hay que iniciar sesión en Cloudflare una vez:  cd nube && npx wrangler login
// El token nunca se imprime: va directo al secreto del Worker y a config.json (permisos 600).
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUTA_CONFIG, leerJson, escribirJson } from './config.js';
import { clienteNube } from './nube.js';

const NUBE = fileURLToPath(new URL('./nube/', import.meta.url));
const PLANTILLA = join(NUBE, 'wrangler.toml');
const CONFIG_WRANGLER = join(NUBE, 'wrangler.local.toml');
const NOMBRE_DB = 'bitacora';

const paso = t => console.log(`→ ${t}`);
function fallar(t, salida = '') {
  console.error(`✗ ${t}${salida ? `\n${salida.trim()}` : ''}`);
  process.exit(1);
}
function ejecutar(cmd, args, { entrada } = {}) {
  const r = spawnSync(cmd, args, { cwd: NUBE, input: entrada, encoding: 'utf8', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  return { ok: r.status === 0, salida: `${r.stdout || ''}${r.stderr || ''}` };
}
const wrangler = (args, opciones) => ejecutar('npx', ['--no-install', 'wrangler', ...args], opciones);

if (!existsSync(join(NUBE, 'node_modules', 'wrangler'))) {
  paso('Instalando wrangler en nube/');
  const r = ejecutar('npm', ['install', '--no-audit', '--no-fund']);
  if (!r.ok) fallar('No se pudo instalar wrangler', r.salida);
}

paso('Revisando la sesión de Cloudflare');
const quien = wrangler(['whoami']);
if (!quien.ok || /not authenticated|You are not logged in/i.test(quien.salida)) {
  fallar('No hay sesión de Cloudflare. Ejecuta una vez:  cd nube && npx wrangler login');
}

paso(`Buscando la base D1 "${NOMBRE_DB}"`);
const buscarDb = () => {
  const r = wrangler(['d1', 'list', '--json']);
  if (!r.ok) fallar('No se pudieron listar las bases D1', r.salida);
  try { return JSON.parse(r.salida.slice(r.salida.indexOf('['))).find(d => d.name === NOMBRE_DB); }
  catch { fallar('No se entendió la respuesta de `wrangler d1 list`', r.salida); }
};
let base = buscarDb();
if (!base) {
  paso(`Creando la base D1 "${NOMBRE_DB}"`);
  const r = wrangler(['d1', 'create', NOMBRE_DB]);
  if (!r.ok) fallar('No se pudo crear la base D1', r.salida);
  base = buscarDb();
}
const idDb = base?.uuid || base?.id;
if (!idDb) fallar('No se encontró el id de la base D1');
writeFileSync(CONFIG_WRANGLER, readFileSync(PLANTILLA, 'utf8').replace('POR_CONFIGURAR', idDb));

paso('Desplegando el Worker');
const despliegue = wrangler(['deploy', '--config', CONFIG_WRANGLER]);
if (!despliegue.ok) fallar('No se pudo desplegar el Worker', despliegue.salida);
const url = /https:\/\/[^\s]+\.workers\.dev/.exec(despliegue.salida)?.[0];
if (!url) fallar('No se encontró la URL del Worker en la salida del despliegue', despliegue.salida);

const previa = leerJson(RUTA_CONFIG) || {};
const token = previa.token || randomBytes(32).toString('hex');
paso('Guardando el token como secreto del Worker');
const secreto = wrangler(['secret', 'put', 'TOKEN', '--config', CONFIG_WRANGLER], { entrada: token });
if (!secreto.ok) fallar('No se pudo guardar el secreto TOKEN', secreto.salida.replaceAll(token, '[TOKEN]'));

escribirJson(RUTA_CONFIG, {
  modo: previa.modo || 'local',
  historial: previa.historial || 'nube',
  ...previa,
  url,
  token,
}, true);

paso('Probando la conexión');
const nube = clienteNube({ url, token });
let error;
for (let intento = 0; intento < 10; intento++) {
  try {
    const proyectos = await nube.listarProyectos();
    console.log(`✓ Nube lista: ${url} · ${proyectos.length} proyectos en la nube · configuración en ${RUTA_CONFIG}`);
    console.log('  Para subir un proyecto, dile a Claude: "pon este proyecto en la nube".');
    process.exit(0);
  } catch (e) {
    error = e;
    await new Promise(r => setTimeout(r, 3000));
  }
}
fallar(`El Worker no respondió bien: ${error.message}`);
