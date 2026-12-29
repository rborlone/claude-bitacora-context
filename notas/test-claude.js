// Pruebas de las herramientas de notas para Claude: sobre una carpeta temporal, sincronizada con el Worker real sobre un D1 simulado.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const tmp = mkdtempSync(join(tmpdir(), 'notas-claude-'));
process.env.BITACORA_DB = join(tmp, 'x.db');
const api = (await import('../nube/worker.js')).default;
const { d1Falso } = await import('../nube/d1-falso.js');
const { abrir } = await import('../db.js');
const { clienteNube } = await import('../nube.js');
const { crearSincronizador } = await import('./sincronizar.js');
const { abrirBoveda } = await import('./boveda.js');
const { agregarTexto, herramientasNotas } = await import('./claude.js');
const { appAbierta } = await import('./local.js');
const { conectar } = await import('./conectar.js');
const { leerConfig } = await import('../config.js');

// --- agregar al final o a una sección ---
assert.equal(agregarTexto('', 'a'), 'a\n');
assert.equal(agregarTexto('# T\n\n', 'a\n\n'), '# T\n\na\n');
assert.equal(agregarTexto('- a\n', '- b'), '- a\n- b\n', 'una lista sigue siendo una sola');
const doc = '# T\n\n## Uno\n- a\n\n```\n## Dos\n```\n\n### Sub\nx\n\n## Dos\ny\n';
assert.equal(agregarTexto(doc, '- z', 'uno'), '# T\n\n## Uno\n- a\n\n```\n## Dos\n```\n\n### Sub\nx\n\n- z\n\n## Dos\ny\n', 'incluye subsecciones e ignora el código');
assert.equal(agregarTexto(doc, 'z', '## DOS'), `${doc}\nz\n`);
assert.throws(() => agregarTexto(doc, 'z', 'Tres'), /no tiene la sección/);

// --- con la nube ---
const remota = new DatabaseSync(':memory:'), DB = d1Falso(remota), TOKEN = 't'.repeat(40);
let caida = false;
const servidor = createServer(async (req, res) => {
  if (caida) return req.socket.destroy();
  const partes = []; for await (const p of req) partes.push(p);
  const r = await api.fetch(new Request(`http://x${req.url}`, { method: req.method, headers: req.headers, body: Buffer.concat(partes) }), { DB, TOKEN });
  res.writeHead(r.status, { 'content-type': 'application/json' }).end(await r.text());
});
await new Promise(ok => servidor.listen(0, '127.0.0.1', ok));
const config = { url: `http://127.0.0.1:${servidor.address().port}`, token: TOKEN, notas: join(tmp, 'notas'), notasNube: true, notasFiltrarSecretos: true };
const nube = clienteNube(config);
let abiertas = 0;
const hacer = c => { const h = herramientasNotas({ db: abrir(), config: c, abrirApp: async () => { abiertas++; }, base: tmp }); return (n, a = {}) => h.find(x => x.name === n).run(a); };
const usar = hacer(config);
const escribir = a => usar('bitacora_nota_escribir', a), organizar = a => usar('bitacora_nota_organizar', a);
const disco = r => readFileSync(join(tmp, 'notas', r), 'utf8');
const autores = ruta => remota.prepare('SELECT accion, autor FROM notas_historial WHERE ruta = ? ORDER BY id').all(ruta).map(f => `${f.accion}:${f.autor.split(':')[0]}`);

const local = hacer({ ...config, notas: join(tmp, 'nada'), notasNube: false });
assert.match(await local('bitacora_notas'), /Todavía no hay notas/);
assert.ok(!existsSync(join(tmp, 'nada')), 'consultar no crea la carpeta');

assert.match(await organizar({ accion: 'crear_proyecto', ruta: 'Web' }), /Web\/Inicio\.md/);
await assert.rejects(escribir({ ruta: 'Wbe/Plan', accion: 'crear', texto: 'x' }), /No existe el proyecto "Wbe"\. Proyectos: Web/);
assert.match(await escribir({ ruta: 'Web/Plan', accion: 'crear', texto: '# Plan\n\n## Tareas\n- una' }), /Nota creada: Web\/Plan\.md$/);
await assert.rejects(escribir({ ruta: 'Web/Plan', accion: 'crear', texto: 'x' }), e => e.estado === 409);
await escribir({ ruta: 'plan', accion: 'agregar', seccion: 'Tareas', texto: '- dos' });
assert.equal(disco('Web/Plan.md'), '# Plan\n\n## Tareas\n- una\n- dos\n');
assert.equal((await nube.notasLeer({ ruta: 'Web/Plan.md' })).texto, disco('Web/Plan.md'), 'queda en la nube');
assert.deepEqual(autores('Web/Plan.md'), ['crear:claude'], 'el historial dice que fue Claude');

// Lo que cambia la persona no queda a nombre de Claude, y lo que hay en la nube se ve antes de escribir.
writeFileSync(join(tmp, 'notas/Web/Mia.md'), 'mía');
await nube.notasEscribir({ ruta: 'Web/Otro.md', texto: 'desde otro equipo #idea', equipo: 'linux' });
await escribir({ ruta: 'Web/Plan', accion: 'reemplazar', buscar: '- una', texto: '- [[Otro]]' });
assert.deepEqual([autores('Web/Mia.md'), autores('Web/Otro.md')], [['crear:equipo'], ['crear:equipo']]);
assert.match(await usar('bitacora_notas', { consulta: 'equipo #idea' }), /Web\/Otro\.md\n {2}desde otro equipo/);
assert.match(await usar('bitacora_notas'), /Proyectos: Web\n\n## Notas \(4\)[\s\S]*Web\/Otro\.md {2}#idea/);
assert.match(await usar('bitacora_nota_leer', { ruta: 'Web/Otro' }), /La enlazan: Web\/Plan\.md\n--- texto de la nota ---\ndesde otro equipo/);

await assert.rejects(escribir({ ruta: 'plan', accion: 'reemplazar', buscar: 'nada', texto: 'x' }), /no está en la nota/);
await assert.rejects(escribir({ ruta: 'plan', accion: 'reemplazar', buscar: '- ', texto: 'x' }), /aparece 2 veces/);
await assert.rejects(escribir({ ruta: 'plan', accion: 'reescribir', texto: 'x' }), /lee la nota de nuevo/);
const version = /Versión: (\w+)/.exec(await usar('bitacora_nota_leer', { ruta: 'plan' }))[1];
await escribir({ ruta: 'plan', accion: 'reescribir', texto: '# Nuevo [[Otro]]\n', version });
assert.equal(disco('Web/Plan.md'), '# Nuevo [[Otro]]\n');
writeFileSync(join(tmp, 'notas/Web/Win.md'), 'a\r\nb\r\n');
await escribir({ ruta: 'win', accion: 'reemplazar', buscar: 'a\nb', texto: 'a\nc' });
assert.equal(disco('Web/Win.md'), 'a\r\nc\r\n', 'conserva los saltos de línea');

// Mover y borrar.
assert.match(await organizar({ accion: 'mover', ruta: 'otro', hacia: 'Web/docs/Guía' }), /Quedó en Web\/docs\/Guía\.md\. Se corrigieron enlaces en 1/);
assert.equal((await nube.notasLeer({ ruta: 'Web/Plan.md' })).texto, '# Nuevo [[Guía]]\n');
await assert.rejects(organizar({ accion: 'mover', ruta: 'Web', hacia: 'Sitio' }), /desde la app/);
await assert.rejects(organizar({ accion: 'borrar', ruta: 'Web' }), /desde la app/);
await assert.rejects(organizar({ accion: 'borrar', ruta: 'Web/docs' }), /Solo se borran notas/);
assert.match(await organizar({ accion: 'borrar', ruta: 'Web/docs/Guía' }), /Se borró Web\/docs\/Guía\.md\. Quedó en \.papelera/);
assert.equal(await nube.notasLeer({ ruta: 'Web/docs/Guía.md' }), null);
assert.deepEqual(autores('Web/docs/Guía.md').at(-1), 'borrar:claude');
for (const ruta of ['../x', 'Web/../../x', '.papelera/x', '']) for (const accion of ['crear', 'agregar']) await assert.rejects(escribir({ ruta, accion, texto: 'x' }));
await assert.rejects(usar('bitacora_nota_leer', { ruta: '../x.db' }), /No existe la nota/);

// Sin red el cambio queda en el equipo y sube después; con contraseñas no sube.
caida = true;
assert.match(await escribir({ ruta: 'plan', accion: 'agregar', texto: 'sin red' }), /Nota actualizada[\s\S]*⚠ No se pudo sincronizar/);
caida = false;
await usar('bitacora_notas');
assert.match((await nube.notasLeer({ ruta: 'Web/Plan.md' })).texto, /sin red/);
assert.match(await escribir({ ruta: 'Web/Clave', accion: 'crear', texto: 'password=Sup3rS3creta!' }), /no se subió porque parece tener una contraseña/);
assert.equal(await nube.notasLeer({ ruta: 'Web/Clave.md' }), null);

// Una nota creada por otro proceso mientras se revisaba la carpeta no se borra en la nube.
const b = abrirBoveda(join(tmp, 'carrera')), db2 = new DatabaseSync(':memory:');
const lento = { ...nube, notasLista: async () => {
  if (!b.existe('Web/Justo.md')) {
    const { version: v } = b.crear({ ruta: 'Web/Justo.md', texto: 'justo' });
    await nube.notasEscribir({ ruta: 'Web/Justo.md', texto: 'justo' });
    db2.prepare('INSERT INTO notas_sync (raiz, ruta, version) VALUES (?, ?, ?)').run(b.raiz, 'Web/Justo.md', v);
  }
  return nube.notasLista();
} };
await crearSincronizador({ db: db2, boveda: b, nube: lento })();
assert.equal((await nube.notasLeer({ ruta: 'Web/Justo.md' }))?.texto, 'justo');

// --- importar ---
const poner = (r, t) => { mkdirSync(join(tmp, 'repo', r, '..'), { recursive: true }); writeFileSync(join(tmp, 'repo', r), t); };
poner('docs/Inicio.md', '# Portada\r\n'); poner('docs/sub/Uso.md', 'ver [inicio](../Inicio.md)'); poner('docs/a: b?.md', 'x'); poner('docs/foto.png', 'x');
poner('docs/node_modules/x.md', 'x'); poner('docs/.oculta.md', 'x'); poner('docs/latin.md', Buffer.from([0xe1, 0x20])); poner('Suelto.MD', 'suelto');
await organizar({ accion: 'crear_proyecto', ruta: 'Docs' });
let imp = await usar('bitacora_nota_importar', { desde: ['repo/docs', join(tmp, 'repo/Suelto.MD')], hacia: 'Docs' });
assert.match(imp, /Importadas \(4\)[\s\S]*a: b\?\.md → a- b-\.md[\s\S]*UTF-8 y no se copiaron \(1\):\n- latin\.md[\s\S]*no son \.md y no se copiaron: 1/);
assert.equal(disco('Docs/Inicio.md'), '# Portada\r\n', 'reemplaza el Inicio vacío del proyecto nuevo, tal cual');
assert.equal((await nube.notasLeer({ ruta: 'Docs/sub/Uso.md' })).texto, 'ver [inicio](../Inicio.md)');
writeFileSync(join(tmp, 'repo/docs/sub/Uso.md'), 'otra versión');
imp = await usar('bitacora_nota_importar', { desde: ['repo/docs/sub'], hacia: 'Docs/sub' });
assert.match(imp, /No se importó ninguna nota\.\nYa existían y no se tocaron \(1\)/);
assert.match(disco('Docs/sub/Uso.md'), /^ver/);
for (const [desde, hacia, error] of [[['repo/nada'], 'Docs', /No existe: repo/], [['repo/docs'], 'Dosc', /No existe el proyecto/], [['notas/Web'], 'Docs', /ya está en la carpeta/], [['.'], 'Docs', /ya está en la carpeta/], [[], '', /destino/]]) {
  await assert.rejects(usar('bitacora_nota_importar', { desde, hacia }), error);
}

// --- conectar con una llave personal ---
const LLAVE = `bn_${'k'.repeat(43)}`;
for (const malo of ['', 'hola', LLAVE, `http://malo.cl/#${LLAVE}`, `https://a.cl/x#${LLAVE}`, `https://a.cl@b.cl/#${LLAVE}`]) {
  await assert.rejects(conectar(malo), e => /no hay una llave/.test(e.message) && !e.message.includes(LLAVE));
}
await assert.rejects(conectar(`${config.url}/#${LLAVE}`), /no es válida o fue anulada/);
assert.ok(!existsSync(join(tmp, 'config.json')), 'si falla, no cambia la configuración');
const apiReal = api.fetch;
api.fetch = (req, env) => apiReal(new Request(req, { headers: { ...Object.fromEntries(req.headers), authorization: req.headers.get('authorization') === `Bearer ${LLAVE}` ? `Bearer ${TOKEN}` : 'x' } }), env);
writeFileSync(join(tmp, 'config.json'), JSON.stringify({ modo: 'local', otra: 1 }));
process.env.BITACORA_NOTAS = join(tmp, 'conectada');
const nuevaMaquina = herramientasNotas({ db: abrir(), config: leerConfig(), abrirApp: async () => {}, conectarCon: () => conectar(` ${config.url}/#${LLAVE}\n`) });
const salidaC = await nuevaMaquina.find(h => h.name === 'bitacora_notas_conectar').run({});
assert.ok(/quedó conectado/.test(salidaC) && !salidaC.includes('bn_'), 'la llave no se le muestra a Claude');
assert.ok(existsSync(join(tmp, 'conectada/Docs/sub/Uso.md')), 'baja las notas');
const guardada = JSON.parse(readFileSync(join(tmp, 'config.json'), 'utf8'));
assert.deepEqual([guardada.otra, guardada.token_notas, guardada.notas_nube], [1, LLAVE, true]);
if (process.platform !== 'win32') assert.equal(statSync(join(tmp, 'config.json')).mode & 0o777, 0o600);
api.fetch = apiReal; rmSync(join(tmp, 'config.json')); delete process.env.BITACORA_NOTAS;

await usar('bitacora_notas_abrir');
assert.equal(abiertas, 1);

// --- la app de verdad: una sola a la vez, y se cierra desde otro proceso ---
const correr = (...args) => new Promise(ok => {
  let salida = '';
  const p = spawn(process.execPath, ['--no-warnings', 'notas.js', '--no-abrir', ...args], { env: { ...process.env, BITACORA_NOTAS: join(tmp, 'app'), BITACORA_CONFIG: join(tmp, 'config.json') } });
  p.stdout.on('data', d => { salida += d; if (/Ctrl\+C/.test(salida)) ok({ p, salida }); });
  p.on('exit', codigo => ok({ p, salida, codigo }));
});
const primera = await correr();
const app = await appAbierta();
assert.equal(app.pid, primera.p.pid);
if (process.platform !== 'win32') assert.equal(statSync(join(tmp, 'notas-app.json')).mode & 0o777, 0o600);
const segunda = await correr();
assert.equal(segunda.codigo, 0);
assert.match(segunda.salida, /ya estaba abierta/);
assert.match(await usar('bitacora_notas_abrir', { cerrar: true }), /se cerró/);
assert.equal(await appAbierta(), null);
assert.ok(!existsSync(join(tmp, 'notas-app.json')));
assert.match((await correr('--cerrar')).salida, /no estaba abierta/);

servidor.close();
rmSync(tmp, { recursive: true });
console.log('✔ notas para Claude: todas las pruebas pasaron');
process.exit(0);
