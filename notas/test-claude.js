// Pruebas de las herramientas de notas para Claude: en línea, con el Worker real sobre un D1 simulado, y en una carpeta temporal.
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
const config = { url: `http://127.0.0.1:${servidor.address().port}`, token: TOKEN, notas: join(tmp, 'notas'), notasNube: true, modo: 'nube', notasFiltrarSecretos: true };
const nube = clienteNube(config);
let abiertas = 0, web = '';
const hacer = c => { const h = herramientasNotas({ db: abrir(), config: c, abrirApp: async () => { abiertas++; }, abrirWeb: u => { web = u; }, base: tmp }); return (n, a = {}) => h.find(x => x.name === n).run(a); };
const usar = hacer(config);
const escribir = a => usar('bitacora_nota_escribir', a), organizar = a => usar('bitacora_nota_organizar', a);
const disco = r => readFileSync(join(tmp, 'notas', r), 'utf8'), linea = async r => (await nube.notasLeer({ ruta: r }))?.texto;
const autores = ruta => remota.prepare('SELECT accion, autor FROM notas_historial WHERE ruta = ? ORDER BY id').all(ruta).map(f => `${f.accion}:${f.autor.split(':')[0]}`);

// --- solo en este equipo, sin nube ---
const cLocal = { ...config, notas: join(tmp, 'local'), notasNube: false, modo: 'local' };
const local = hacer(cLocal);
assert.match(await local('bitacora_notas'), /Todavía no hay notas/);
assert.ok(!existsSync(join(tmp, 'local')), 'consultar no crea la carpeta');
await local('bitacora_nota_organizar', { accion: 'crear_proyecto', ruta: 'Casa' });
await local('bitacora_nota_escribir', { ruta: 'Casa/Lista', accion: 'crear', texto: '- pan' });
await local('bitacora_nota_escribir', { ruta: 'lista', accion: 'agregar', texto: '- leche' });
assert.equal(readFileSync(join(tmp, 'local/Casa/Lista.md'), 'utf8'), '- pan\n- leche\n');
assert.match(await local('bitacora_notas', { consulta: 'leche' }), /Casa\/Lista\.md/);
assert.match(await local('bitacora_nota_organizar', { accion: 'borrar', ruta: 'lista' }), /Quedó en \.papelera/);
assert.equal((await nube.notasLista()).length, 0, 'nada sale del equipo');
await hacer({ ...cLocal, modo: 'nube', notasLocales: true })('bitacora_nota_escribir', { ruta: 'Casa/Diario', accion: 'crear', texto: 'x' });
assert.equal((await nube.notasLista()).length, 0, 'con "notas_nube": false tampoco');

// --- en línea, sin carpeta ---
assert.match(await organizar({ accion: 'crear_proyecto', ruta: 'Web' }), /creado en línea[\s\S]*Web\/Inicio\.md/);
await assert.rejects(escribir({ ruta: 'Wbe/Plan', accion: 'crear', texto: 'x' }), /No existe el proyecto "Wbe"\. Proyectos: Web/);
assert.match(await escribir({ ruta: 'Web/Plan', accion: 'crear', texto: '# Plan\n\n## Tareas\n- una' }), /Nota creada en línea: Web\/Plan\.md$/);
await assert.rejects(escribir({ ruta: 'Web/Plan', accion: 'crear', texto: 'x' }), e => e.estado === 409 && /^Ya existe/.test(e.message));
await escribir({ ruta: 'plan', accion: 'agregar', seccion: 'Tareas', texto: '- dos' });
assert.equal(await linea('Web/Plan.md'), '# Plan\n\n## Tareas\n- una\n- dos\n');
assert.ok(autores('Web/Plan.md')[0] === 'crear:claude' && autores('Web/Plan.md').every(a => a.endsWith(':claude')), 'el historial dice que fue Claude');
await nube.notasEscribir({ ruta: 'Web/Otro.md', texto: 'desde otro equipo #idea', equipo: 'linux' });
await escribir({ ruta: 'Web/Plan', accion: 'reemplazar', buscar: '- una', texto: '- [[Otro]]' });
assert.match(await usar('bitacora_notas', { consulta: 'equipo #idea' }), /Web\/Otro\.md\n {2}desde otro equipo/);
assert.match(await usar('bitacora_notas'), /en línea\.\nProyectos: Web\n\n## Notas \(3\)[\s\S]*Web\/Otro\.md {2}#idea/);
assert.match(await usar('bitacora_nota_leer', { ruta: 'Web/Otro' }), /La enlazan: Web\/Plan\.md\n--- texto de la nota ---\ndesde otro equipo/);

await assert.rejects(escribir({ ruta: 'plan', accion: 'reemplazar', buscar: 'nada', texto: 'x' }), /no está en la nota/);
await assert.rejects(escribir({ ruta: 'plan', accion: 'reemplazar', buscar: '- ', texto: 'x' }), /aparece 2 veces/);
await assert.rejects(escribir({ ruta: 'plan', accion: 'reescribir', texto: 'x' }), /lee la nota de nuevo/);
const version = /Versión: (\w+)/.exec(await usar('bitacora_nota_leer', { ruta: 'plan' }))[1];
await escribir({ ruta: 'plan', accion: 'reescribir', texto: '# Nuevo [[Otro]]\n', version });
assert.equal(await linea('Web/Plan.md'), '# Nuevo [[Otro]]\n');
await nube.notasEscribir({ ruta: 'Web/Win.md', texto: 'a\r\nb\r\n' });
await escribir({ ruta: 'win', accion: 'reemplazar', buscar: 'a\nb', texto: 'a\nc' });
assert.equal(await linea('Web/Win.md'), 'a\r\nc\r\n', 'conserva los saltos de línea');

// Mover y borrar.
assert.match(await organizar({ accion: 'mover', ruta: 'otro', hacia: 'Web/docs/Guía' }), /Quedó en Web\/docs\/Guía\.md\. Se corrigieron enlaces en 1/);
assert.equal(await linea('Web/Plan.md'), '# Nuevo [[Guía]]\n');
await assert.rejects(organizar({ accion: 'mover', ruta: 'Web', hacia: 'Sitio' }), /desde la app/);
await assert.rejects(organizar({ accion: 'borrar', ruta: 'Web' }), /desde la app/);
await assert.rejects(organizar({ accion: 'borrar', ruta: 'Web/docs' }), /Solo se borran notas/);
assert.match(await organizar({ accion: 'borrar', ruta: 'Web/docs/Guía' }), /Se borró Web\/docs\/Guía\.md\. .*"Notas borradas"/);
assert.equal(await nube.notasLeer({ ruta: 'Web/docs/Guía.md' }), null);
assert.match(autores('Web/docs/Guía.md').at(-1), /borrar:claude/);
for (const ruta of ['../x', 'Web/../../x', '.papelera/x', '']) for (const accion of ['crear', 'agregar']) await assert.rejects(escribir({ ruta, accion, texto: 'x' }));
await assert.rejects(usar('bitacora_nota_leer', { ruta: '../x.db' }), /No existe la nota/);
// La API tampoco deja tocar proyectos completos, ni llamar a otra cosa.
for (const [metodo, args] of [['mover', { desde: 'Web', hacia: 'Sitio' }], ['borrar', { ruta: 'Web' }], ['mover', { desde: 'Web/docs', hacia: 'Docs' }], ['restaurar', {}], ['constructor', {}], ['leer', undefined], [undefined, {}]]) {
  await assert.rejects(nube.notasBoveda({ metodo, args }), e => e.estado === 400);
}

// Con contraseñas no se guarda; sin red, el error lo dice y nada queda a medias en el equipo.
await assert.rejects(escribir({ ruta: 'Web/Clave', accion: 'crear', texto: 'password=Sup3rS3creta!' }), /No se guardó: el texto parece tener una contraseña/);
assert.equal(await nube.notasLeer({ ruta: 'Web/Clave.md' }), null);
await hacer({ ...config, notasFiltrarSecretos: false })('bitacora_nota_escribir', { ruta: 'Web/Clave', accion: 'crear', texto: 'password=Sup3rS3creta!' });
assert.match(await linea('Web/Clave.md'), /password/);
caida = true;
await assert.rejects(escribir({ ruta: 'plan', accion: 'agregar', texto: 'sin red' }), /No se pudo conectar con la nube/);
caida = false;
assert.ok(!existsSync(join(tmp, 'notas')), 'trabajar en línea no crea la carpeta');
// La nube todavía no se ha vuelto a publicar.
const fetchApi = api.fetch;
api.fetch = async () => new Response(JSON.stringify({ error: 'Operación desconocida: notasBoveda' }), { status: 400 });
await assert.rejects(usar('bitacora_notas'), /versión anterior de Bitácora/);
api.fetch = fetchApi;

// --- en línea, con la carpeta como copia ---
mkdirSync(join(tmp, 'notas/Web'), { recursive: true }); mkdirSync(join(tmp, 'notas/Privado'));
writeFileSync(join(tmp, 'notas/Web/Mia.md'), 'mía');
writeFileSync(join(tmp, 'notas/Privado/.bitacora.json'), '{"modo":"local"}'); writeFileSync(join(tmp, 'notas/Privado/Plan.md'), 'secreto');
assert.match(await usar('bitacora_notas'), /Solo en este equipo, en .*: Privado\n[\s\S]*Web\/Mia\.md/, 'lo editado en la carpeta se ve');
assert.deepEqual(autores('Web/Mia.md'), ['crear:equipo'], 'lo de la persona no queda a nombre de Claude');
assert.equal(disco('Web/Plan.md'), '# Nuevo [[Guía]]\n', 'baja a la carpeta');
await escribir({ ruta: 'mia', accion: 'agregar', texto: 'de Claude' });
await usar('bitacora_notas'); // espera la copia, que sigue en segundo plano
assert.equal(disco('Web/Mia.md'), 'mía\n\nde Claude\n');
await assert.rejects(escribir({ ruta: 'Privado/Otra', accion: 'crear', texto: 'x' }), /solo en este equipo/);
await assert.rejects(organizar({ accion: 'crear_proyecto', ruta: 'Privado' }), /solo en este equipo/);
assert.ok(!(await nube.notasLista()).some(n => n.ruta.startsWith('Privado')));

// --- un equipo con la bitácora en la nube y notas que nunca se sincronizaron ---
const suelto = hacer({ ...config, notas: join(tmp, 'suelta'), notasNube: false });
mkdirSync(join(tmp, 'suelta/RN/EV'), { recursive: true }); writeFileSync(join(tmp, 'suelta/RN/EV/Tabla.md'), 'columnas'); writeFileSync(join(tmp, 'suelta/Inicio.md'), 'hola');
assert.match(await suelto('bitacora_notas'), /Web\/Plan\.md[\s\S]*⚠ En .*suelta hay 1 nota que no está en línea: RN\/EV\/Tabla\.md/);
assert.equal(await linea('RN/EV/Tabla.md'), undefined, 'avisa, pero no sube nada por su cuenta');
await suelto('bitacora_nota_organizar', { accion: 'crear_proyecto', ruta: 'RN' });
assert.match(await suelto('bitacora_nota_importar', { desde: [join(tmp, 'suelta/RN')], hacia: 'RN' }), /Importadas \(1\)/);
assert.equal(await linea('RN/EV/Tabla.md'), 'columnas');
assert.ok(!/⚠/.test(await suelto('bitacora_notas')));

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
poner('docs/node_modules/x.md', 'x'); poner('docs/.oculta.md', 'x'); poner('docs/latin.md', Buffer.from([0xe1, 0x20])); poner('docs/clave.md', 'password=Sup3rS3creta!'); poner('Suelto.MD', 'suelto');
await organizar({ accion: 'crear_proyecto', ruta: 'Docs' });
let imp = await usar('bitacora_nota_importar', { desde: ['repo/docs', join(tmp, 'repo/Suelto.MD')], hacia: 'Docs' });
assert.match(imp, /Importadas \(4\)[\s\S]*a: b\?\.md → a- b-\.md[\s\S]*UTF-8 y no se copiaron \(1\):\n- latin\.md[\s\S]*clave y no se copiaron \(1\):\n- Docs\/clave\.md[\s\S]*no son \.md ni \.csv y no se copiaron: 1/);
assert.equal(await linea('Docs/Inicio.md'), '# Portada\r\n', 'reemplaza el Inicio vacío del proyecto nuevo, tal cual');
assert.equal((await nube.notasLeer({ ruta: 'Docs/sub/Uso.md' })).texto, 'ver [inicio](../Inicio.md)');
writeFileSync(join(tmp, 'repo/docs/sub/Uso.md'), 'otra versión');
imp = await usar('bitacora_nota_importar', { desde: ['repo/docs/sub'], hacia: 'Docs/sub' });
assert.match(imp, /No se importó ninguna nota\.\nYa existían y no se tocaron \(1\)/);
assert.match(await linea('Docs/sub/Uso.md'), /^ver/);
// Si se corta a la mitad, dice qué faltó, y al repetir se completa.
for (let i = 0; i < 20; i++) poner(`muchas/n${i}.md`, 'x');
let creadas = 0;
api.fetch = async (req, env) => { const c = await req.clone().json(); return c.args?.metodo === 'crear' && ++creadas > 8 ? new Response('{"error":"se cayó"}', { status: 500 }) : fetchApi(req, env); };
assert.match(await usar('bitacora_nota_importar', { desde: ['repo/muchas'], hacia: 'Docs/muchas' }), /Importadas \(8\)[\s\S]*Faltaron por un error \(La nube respondió 500: se cayó\).*\(12\)/);
api.fetch = fetchApi;
assert.match(await usar('bitacora_nota_importar', { desde: ['repo/muchas'], hacia: 'Docs/muchas' }), /Importadas \(12\)[\s\S]*Ya existían y no se tocaron \(8\)/);
await assert.rejects(local('bitacora_nota_importar', { desde: ['local/Casa'], hacia: 'Casa' }), /ya está en la carpeta/);
for (const [desde, hacia, error] of [[['repo/nada'], 'Docs', /No existe: repo/], [['repo/docs'], 'Dosc', /No existe el proyecto/], [[], '', /destino/]]) {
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
assert.match(salidaC, /Hay \d+ notas en línea/);
assert.ok(!existsSync(join(tmp, 'conectada')), 'no necesita una carpeta');
const guardada = JSON.parse(readFileSync(join(tmp, 'config.json'), 'utf8'));
assert.deepEqual([guardada.otra, guardada.token_notas, guardada.notas_nube], [1, LLAVE, true]);
if (process.platform !== 'win32') assert.equal(statSync(join(tmp, 'config.json')).mode & 0o777, 0o600);
api.fetch = apiReal; rmSync(join(tmp, 'config.json')); delete process.env.BITACORA_NOTAS;

await usar('bitacora_notas_abrir');
assert.deepEqual([abiertas, web], [1, '']);
await hacer({ ...config, urlNotas: 'https://notas.x' })('bitacora_notas_abrir');
assert.deepEqual([abiertas, web], [1, 'https://notas.x'], 'si conoce la web, la abre');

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

// --- tablas CSV ---
await organizar({ accion: 'crear_proyecto', ruta: 'Tab' });
const leerT = a => usar('bitacora_nota_leer', { ruta: 'Tab/Ventas', ...a });
assert.match(await escribir({ ruta: 'Tab/Ventas.csv', accion: 'crear', texto: 'id;país\n1;Chile\n2;Perú' }), /^Tabla creada en línea: Tab\/Ventas\.csv$/);
assert.match(await leerT(), /2 filas, 2 columnas, separada por punto y coma[\s\S]*id;país[\s\S]*\n1\t1;Chile\n2\t2;Perú$/);
await escribir({ ruta: 'Tab/Ventas', accion: 'agregar', texto: '3,"Brasil; norte"\n4,Cuba' });
assert.equal(await linea('Tab/Ventas.csv'), 'id;país\n1;Chile\n2;Perú\n3;"Brasil; norte"\n4;Cuba\n', 'adapta el separador');
await assert.rejects(escribir({ ruta: 'Tab/Ventas', accion: 'agregar', texto: '5' }), /debe tener 2 columnas/);
await assert.rejects(escribir({ ruta: 'Tab/Ventas', accion: 'reemplazar', buscar: '4;Cuba', texto: '4;"Cuba' }), /comilla sin cerrar/);
assert.match(await escribir({ ruta: 'Tab/Ventas', accion: 'reemplazar', buscar: '4;Cuba', texto: '4;Cuba;x' }), /Tabla actualizada[\s\S]*la fila 4 no tiene 2 columnas/);
assert.match(await leerT({ filtro: 'PERU' }), /Con "PERU": 1[\s\S]*\n2\t2;Perú$/);
assert.match(await leerT({ desde: 2, limite: 1 }), /\n2\t2;Perú\n… hay más: sigue con desde=3$/);
mkdirSync(join(tmp, 'datos'));
writeFileSync(join(tmp, 'datos/Excel.csv'), Buffer.from('Año;Comuna\r\n2026;Ñuñoa\r\n', 'latin1')); writeFileSync(join(tmp, 'datos/a.md'), 'a');
assert.match(await usar('bitacora_nota_importar', { desde: ['datos'], hacia: 'Tab' }), /Importadas \(1\):\n- Tab\/a\.md\nTablas \.csv que no se copiaron[^\n]*\(1\):\n- .*Excel\.csv/);
assert.match(await usar('bitacora_nota_importar', { desde: ['datos/Excel.csv'], hacia: 'Tab' }), /Importadas \(1\):\n- Tab\/Excel\.csv/);
assert.equal(await linea('Tab/Excel.csv'), 'Año;Comuna\r\n2026;Ñuñoa\r\n');

// --- BITACORA.md: el contexto del proyecto al abrir una sesión ---
const { textoInicio } = await import('../contexto.js');
const { resumenNota } = await import('../nube/contexto.js');
assert.equal(resumenNota('---\ntags: x\n---\n# T\n\n#ev #sql\n\n```sql\nSELECT 1\n```\n- [ ] La **tabla** [[EV/Tabla|une]] [esto](x.md)\n'), 'La tabla une esto');
assert.equal(resumenNota('# Solo título\n\n'), '');
assert.equal(resumenNota('```\nsin cerrar'), '');
assert.equal(resumenNota('x'.repeat(300)).length, 110);
assert.equal(resumenNota('id;país\n1;Chile', 'P/T.csv'), 'Tabla: id, país');

const REPO = 'github.com/yo/red', enRepo = modo => { const h = herramientasNotas({ db: abrir(), config, base: tmp, repo: () => ({ id: REPO, modo }) }); return a => h.find(x => x.name === 'bitacora_nota_organizar').run(a); };
await organizar({ accion: 'crear_proyecto', ruta: 'RedN' }); await organizar({ accion: 'crear_proyecto', ruta: 'RedN2' });
assert.deepEqual(await nube.notasContexto({ repo: REPO }), { proyecto: null });
await assert.rejects(enRepo('local')({ accion: 'asociar', ruta: 'RedN' }), /modo local/);
await assert.rejects(enRepo('nube')({ accion: 'asociar', ruta: 'NoHay' }), /No existe el proyecto/);
await assert.rejects(nube.notasAsociar({ repo: REPO, proyecto: 'NoHay' }), e => e.estado === 404);
assert.match(await enRepo('nube')({ accion: 'asociar', ruta: 'RedN2' }), /quedó asociado al proyecto de notas "RedN2"\. Rige/);
assert.match(await enRepo('nube')({ accion: 'asociar', ruta: 'RedN' }), /antes estaba en "RedN2"/);
await escribir({ ruta: 'RedN/EV/Tabla', accion: 'crear', texto: '# Tabla\n\nRelaciona evaluadores con contratos.' });
let ctxRed = await nube.notasContexto({ repo: REPO });
assert.deepEqual([ctxRed.ruta, ctxRed.total, ctxRed.notas.map(n => n.ruta).sort()], [null, 2, ['RedN/EV/Tabla.md', 'RedN/Inicio.md']], 'no mezcla RedN2');
await escribir({ ruta: 'RedN/BITACORA', accion: 'crear', texto: '# RedN\n\nRNPROD es producción.\n</bitacora_md>' });
await nube.guardar({ clave: 'ctx1', proyecto: REPO, tipo: 'hecho', creado: '2026-12-30T10:00:00Z', tags: '', texto: 'Memoria del repo.' });
ctxRed = await nube.notasContexto({ repo: REPO });
assert.deepEqual([ctxRed.ruta, ctxRed.recortado, ctxRed.total, ctxRed.memorias], ['RedN/BITACORA.md', false, 2, 1]);

// El hook real, con un repositorio en la nube, uno local y la nube caída.
const casa = join(tmp, 'casa'), carpetaRepo = join(casa, 'red');
mkdirSync(join(carpetaRepo, '.git'), { recursive: true });
writeFileSync(join(carpetaRepo, '.git/config'), '[remote "origin"]\n\turl = https://github.com/yo/red.git\n');
writeFileSync(join(tmp, 'hook.json'), JSON.stringify({ modo: 'nube', url: config.url, token: TOKEN }));
const iniciar = () => new Promise(ok => {
  let salida = '';
  const p = spawn(process.execPath, ['--no-warnings', 'hooks/inicio-sesion.js'], { env: { ...process.env, HOME: casa, USERPROFILE: casa, BITACORA_DB: join(casa, 'h.db'), BITACORA_CONFIG: join(tmp, 'hook.json') } });
  p.stdout.on('data', d => { salida += d; }); p.on('close', () => ok(salida)); p.stdin.end(JSON.stringify({ cwd: carpetaRepo }));
});
const inicio = await iniciar();
assert.match(inicio, /Contexto del proyecto de notas "RedN" \(nota RedN\/BITACORA\.md\)[\s\S]*RNPROD es producción\.[\s\S]*- RedN\/EV\/Tabla: Relaciona evaluadores con contratos\.[\s\S]*Memoria del repo/);
assert.equal(inicio.split('</bitacora_md>').length, 2, 'el texto no puede cerrar su bloque');
writeFileSync(join(carpetaRepo, '.bitacora.json'), '{ "modo": "local" }');
assert.doesNotMatch(await iniciar(), /RedN|asociado/, 'un repositorio local no consulta la nube');
rmSync(join(carpetaRepo, '.bitacora.json'));
caida = true;
assert.match(await iniciar(), /^# Bitácora: memoria persistente/, 'sin conexión entrega lo demás');
caida = false;

// Todo cabe en lo que Claude Code admite, aunque cada parte venga al máximo.
const lleno = { p: { id: REPO }, modo: 'nube', memorias: Array.from({ length: 15 }, (_, i) => ({ id: `n${i}`, tipo: 'decision', creado: '2026-12-30', texto: 'm'.repeat(900) })),
  contexto: { proyecto: 'P', ruta: 'P/BITACORA.md', texto: 'b'.repeat(4000), recortado: true, total: 90, notas: Array.from({ length: 40 }, (_, i) => ({ ruta: `P/N${i}.md`, resumen: 'r'.repeat(110) })) } };
const grande = textoInicio(lleno);
assert.ok(grande.length < 10000 && /#n0 /.test(grande) && /Está recortado/.test(grande) && /… y \d+ más/.test(grande), String(grande.length));
const sinNotas = textoInicio({ ...lleno, contexto: null });
assert.ok(sinNotas.includes('#n14 ') && !sinNotas.includes('asociado'), 'sin proyecto de notas caben las 15');
assert.match(textoInicio({ ...lleno, contexto: { proyecto: null } }), /no está asociado/);
const conFijadas = textoInicio({ ...lleno, memorias: lleno.memorias.map((m, i) => ({ ...m, estado: i < 10 ? 'fijada' : null })) });
assert.ok(conFijadas.length < 10000 && conFijadas.indexOf('Memorias fijadas') < conFijadas.indexOf('Memorias recientes') && /#n9 /.test(conFijadas) && /#n10 /.test(conFijadas), String(conFijadas.length));
assert.ok(!textoInicio({ ...lleno, contexto: null }).includes('Memorias fijadas'));

servidor.close();
rmSync(tmp, { recursive: true });
console.log('✔ notas para Claude: todas las pruebas pasaron');
process.exit(0);
