#!/usr/bin/env node
// Publica la app de notas en línea (Worker "bitacora-notas"). Antes: npm run configurar, que crea la base y la API.
//   npm run configurar-web                                         la publica cerrada y muestra su dirección
//   npm run configurar-web -- --google-id X --admin tu@correo.cl   activa el login de Google, con ese administrador general
// El secreto de Google no pasa por aquí: lo pide wrangler, con el comando que muestra este script.
// Los datos quedan en nube/wrangler.web.local.toml y no hace falta repetirlos en los siguientes despliegues.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const NUBE = fileURLToPath(new URL('./nube/', import.meta.url));
const NOMBRE = 'wrangler.web.local.toml';
const leer = f => (existsSync(join(NUBE, f)) ? readFileSync(join(NUBE, f), 'utf8') : '');
const valor = (toml, k) => new RegExp(`^${k} = "([^"]*)"`, 'm').exec(toml)?.[1] || '';
function fallar(t) { console.error(`✗ ${t}`); process.exit(1); }
const wrangler = (...args) => {
  const r = spawnSync('npx', ['--no-install', 'wrangler', ...args, '--config', NOMBRE],
    { cwd: NUBE, encoding: 'utf8', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  return { ok: r.status === 0, salida: `${r.stdout || ''}${r.stderr || ''}` };
};

let args;
try { args = parseArgs({ options: { 'google-id': { type: 'string' }, admin: { type: 'string' } } }).values; }
catch (e) { fallar(e.message); }

const idDb = valor(leer('wrangler.local.toml'), 'database_id');
if (!idDb) fallar('Primero configura la nube:  npm run configurar');
const previo = leer(NOMBRE);
const googleId = args['google-id'] ?? valor(previo, 'GOOGLE_ID');
const admin = (args.admin ?? valor(previo, 'ADMIN')).toLowerCase();
if (googleId && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(googleId)) fallar('El id de Google debe terminar en .apps.googleusercontent.com');
if (admin && !/^[^\s@",]+@[^\s@",]+$/.test(admin)) fallar('--admin debe ser un correo');

writeFileSync(join(NUBE, NOMBRE), leer('wrangler.web.toml').replace('POR_CONFIGURAR', idDb)
  .replace('GOOGLE_ID = ""', `GOOGLE_ID = "${googleId}"`).replace('ADMIN = ""', `ADMIN = "${admin}"`));

console.log('→ Desplegando la app de notas');
const r = wrangler('deploy');
if (!r.ok) fallar(`No se pudo desplegar\n${r.salida.trim()}`);
const url = /https:\/\/[^\s]+\.workers\.dev/.exec(r.salida)?.[0];
console.log(`✓ ${url || 'Desplegada'}`);
const conSecreto = /"GOOGLE_SECRETO"/.test(wrangler('secret', 'list').salida);
if (googleId && admin && conSecreto) console.log(`  Login de Google activo. Administrador general: ${admin}`);
else {
  console.log('  Está cerrada para todos. Falta:');
  if (!googleId || !admin) console.log('  - npm run configurar-web -- --google-id <id> --admin <tu correo>');
  if (!conSecreto) console.log(`  - cd nube && npx wrangler secret put GOOGLE_SECRETO --config ${NOMBRE}   (pega ahí el secreto de Google)`);
  if (url) console.log(`  URI de redirección para Google: ${url}/entrar/google`);
}
