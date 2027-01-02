// Pruebas: base en memoria, nube simulada (el Worker real sobre un D1 falso hecho con node:sqlite) y servidor MCP real por stdio.
// Todo usa una carpeta temporal: nunca toca ~/.bitacora.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, rmSync, utimesSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const tmp = mkdtempSync(join(tmpdir(), 'bitacora-'));
process.env.BITACORA_DB = join(tmp, 'principal.db');
for (const v of ['BITACORA_CONFIG', 'BITACORA_MODO', 'BITACORA_URL', 'BITACORA_TOKEN', 'BITACORA_HISTORIAL']) delete process.env[v];

const { abrir, adaptador, buscarDocumentos, consultaFts } = await import('./db.js');
const { operaciones } = await import('./motor.js');
const { abrirAlmacen } = await import('./almacen.js');
const { importarTranscript } = await import('./transcript.js');
const { filtrarSecretos } = await import('./secretos.js');
const { raizProyecto, infoProyecto, normalizarRemote, proyectoDesdeTexto, idDeRuta, normalizarIdLegado, rutaDeId } = await import('./proyecto.js');
const { trocear, tituloDeArchivo, indexarFuente, quitarFuente, listarFuentes } = await import('./documentos.js');
const { clienteNube } = await import('./nube.js');
const { d1Falso } = await import('./nube/d1-falso.js');
const worker = (await import('./nube/worker.js')).default;

// --- consulta FTS ---
assert.equal(consultaFts('x"b) NEAR *'), '"x" OR "b" OR "NEAR"', 'escapa sintaxis FTS5');
assert.equal(consultaFts('recuperación de la base de datos'), '"recuperación" OR "base" OR "datos"', 'quita palabras vacías');
assert.equal(consultaFts('de la'), '"de" OR "la"', 'si solo hay palabras vacías, las usa');

// --- secretos ---
const s = filtrarSecretos;
assert.equal(s('usa ghp_' + 'a'.repeat(36) + ' para clonar'), 'usa [SECRETO:github] para clonar');
assert.equal(s('Server=db;User Id=sa;Password=Sup3rS3creta;'), 'Server=db;User Id=sa;Password=[SECRETO:clave];');
assert.equal(s('postgres://admin:clave123@host/db'), 'postgres://admin:[SECRETO:url]@host/db');
assert.equal(s('Authorization: Bearer abcdefghijklmnopqrstuvwxyz123'), 'Authorization: Bearer [SECRETO:bearer]');
assert.equal(s('key sk-ant-api03-' + 'x'.repeat(30)), 'key [SECRETO:anthropic]');
assert.equal(s('AKIAABCDEFGHIJKLMNOP'), '[SECRETO:aws]');
assert.match(s('-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----'), /^\[SECRETO:clave privada\]$/);
assert.equal(s('token = process.env.TOKEN'), 'token = process.env.TOKEN', 'no toca referencias');
assert.equal(s('password: ${DB_PASS}'), 'password: ${DB_PASS}');
assert.equal(s('el índice IX_Contrato está fragmentado'), 'el índice IX_Contrato está fragmentado');
assert.equal(s(s('api_key=abcdef123456')), 'api_key=[SECRETO:clave]', 'idempotente');

// --- identidad del proyecto ---
assert.equal(normalizarRemote('git@github.com:rborlone/claude-bitacora-context.git'), 'github.com/rborlone/claude-bitacora-context');
assert.equal(normalizarRemote('https://GitHub.com/rborlone/x/'), 'github.com/rborlone/x');
assert.equal(normalizarRemote('ssh://git@github.com:22/rborlone/x.git'), 'github.com/rborlone/x');
assert.equal(normalizarRemote('https://org@dev.azure.com/org/Proy/_git/Repo'), 'dev.azure.com/org/Proy/_git/Repo');
assert.equal(normalizarRemote('git@ssh.dev.azure.com:v3/org/Proy/Repo'), 'ssh.dev.azure.com/v3/org/Proy/Repo');

const repo = join(tmp, 'repo');
mkdirSync(join(repo, '.git'), { recursive: true });
mkdirSync(join(repo, 'src', 'api'), { recursive: true });
assert.equal(raizProyecto(join(repo, 'src', 'api')), repo);
assert.equal(infoProyecto(join(repo, 'src')).id, repo, 'sin remote usa la raíz');
assert.equal(raizProyecto(join(tmp, 'suelto')), join(tmp, 'suelto'), 'fuera de git usa la carpeta');

const conRemote = join(tmp, 'con-remote');
mkdirSync(join(conRemote, '.git'), { recursive: true });
writeFileSync(join(conRemote, '.git', 'config'),
  '[core]\n\tbare = false\n[remote "upstream"]\n\turl = git@github.com:otro/x.git\n[remote "origin"]\n\turl = git@github.com:yo/app.git\n');
const arbol = join(tmp, 'worktree');
mkdirSync(join(conRemote, '.git', 'worktrees', 'w'), { recursive: true });
writeFileSync(join(conRemote, '.git', 'worktrees', 'w', 'commondir'), '../..\n');
mkdirSync(arbol);
writeFileSync(join(arbol, '.git'), `gitdir: ${join(conRemote, '.git', 'worktrees', 'w')}\n`);
assert.deepEqual(infoProyecto(join(conRemote)), { id: 'github.com/yo/app', raiz: conRemote }, 'prefiere origin');
assert.equal(infoProyecto(arbol).id, 'github.com/yo/app', 'un worktree comparte la identidad del repo');
assert.deepEqual(proyectoDesdeTexto('github.com/yo/app'), { id: 'github.com/yo/app', raiz: '' });
assert.equal(proyectoDesdeTexto(conRemote).id, 'github.com/yo/app');

// Las carpetas del home se identifican relativas a él, iguales en macOS y Linux.
assert.equal(idDeRuta('/Users/yo', '/Users/yo'), '~');
assert.equal(idDeRuta('/Users/yo/Proyectos/x', '/Users/yo'), '~/Proyectos/x');
assert.equal(idDeRuta('/Users/yoyo/x', '/Users/yo'), '/Users/yoyo/x', 'no confunde un prefijo con el home');
assert.equal(normalizarIdLegado('/home/yo/Proyectos/x'), '~/Proyectos/x');
assert.equal(normalizarIdLegado('/Users/yo'), '~');
assert.equal(normalizarIdLegado('/var/x'), '/var/x');
assert.equal(normalizarIdLegado('github.com/yo/app'), 'github.com/yo/app');
assert.equal(rutaDeId('~/Proyectos/x', '/home/yo'), '/home/yo/Proyectos/x');
assert.equal(proyectoDesdeTexto('/home/otra-maquina/Proyectos/no-existe').id, '~/Proyectos/no-existe');

// --- motor sobre la base local ---
const db = abrir(':memory:');
const local = operaciones(adaptador(db));
const id = await local.guardar({ clave: 'k1', proyecto: '/p', tipo: 'decision', creado: '2026-10-01T00:00:00Z', tags: 'bd', texto: 'Decidimos usar SQLite con FTS5 en vez de MongoDB' });
assert.equal(await local.guardar({ clave: 'k1', proyecto: '/p', creado: 'x', texto: 'otro' }), id, 'la clave repetida no duplica');
await local.guardar({ clave: 'k2', proyecto: '/otro', tipo: 'hecho', creado: '2026-10-02T00:00:00Z', texto: 'El índice IX_Contrato está fragmentado' });
assert.equal((await local.buscar({ consulta: 'mongodb', proyecto: '/p' })).memorias[0].id, id);
assert.equal((await local.buscar({ consulta: 'indice', proyecto: '/otro' })).memorias.length, 1, 'ignora tildes');
assert.equal((await local.buscar({ consulta: 'indice', proyecto: '/p' })).memorias.length, 0, 'filtra por proyecto');
assert.equal((await local.buscar({ consulta: 'índice' })).memorias.length, 1, 'sin proyecto busca en todos');
assert.equal((await local.recientes({ proyecto: '/p' })).length, 1);
assert.equal(await local.insertar({ tabla: 'mensajes', filas: [{ clave: 'u1', proyecto: '/p', rol: 'user', texto: 'hola' }, { clave: 'u1', proyecto: '/p', rol: 'user', texto: 'hola' }] }), 1);
assert.deepEqual((await local.proyectosConDatos()).sort(), ['/otro', '/p']);
assert.equal((await local.exportar({ tabla: 'memorias', proyecto: '/p' })).length, 1);
assert.equal(await local.olvidar({ id }), 1);
assert.equal((await local.buscar({ consulta: 'mongodb' })).memorias.length, 0, 'olvidar también quita del índice');
assert.equal(await local.borrarProyecto({ proyecto: '/p' }), 1);

// --- migración desde el esquema de v0.3 ---
const vieja = join(tmp, 'vieja.db');
const dv = new DatabaseSync(vieja);
// --- fijar y archivar ---
{
  const bd = abrir(':memory:'), m = operaciones(adaptador(bd)), ids = [];
  for (let i = 0; i < 12; i++) ids.push(await m.guardar({ clave: `f${i}`, proyecto: 'p', tipo: 'nota', creado: `2026-01-${10 + i}`, tags: '', texto: `memoria ${i}` }));
  for (const id of ids.slice(0, 10)) assert.equal(await m.marcarMemoria({ id, estado: 'fijada' }), 'ok');
  assert.deepEqual([await m.marcarMemoria({ id: ids[10], estado: 'fijada' }), await m.marcarMemoria({ id: ids[0], estado: 'fijada' }), await m.marcarMemoria({ id: 999, estado: null })], ['lleno', 'ok', 'no existe']);
  await assert.rejects(m.marcarMemoria({ id: ids[0], estado: 'x' }));
  assert.deepEqual((await m.recientes({ proyecto: 'p', limite: 11 })).map(x => x.id), [...ids.slice(0, 10).reverse(), ids[11]]);
  await m.marcarMemoria({ id: ids[0], estado: 'archivada' });
  assert.equal(await m.marcarMemoria({ id: ids[10], estado: 'fijada' }), 'ok', 'archivar una fijada deja su lugar');
  assert.equal((await m.recientes({})).length, 11);
  await m.olvidar({ id: ids[0] });
  assert.equal(bd.prepare("SELECT COUNT(*) AS n FROM memorias_estado WHERE clave = 'f0'").get().n, 0, 'al borrarla se borra su estado');
}

dv.exec(`CREATE VIRTUAL TABLE memorias USING fts5(texto, tags, proyecto UNINDEXED, tipo UNINDEXED, creado UNINDEXED);
  CREATE VIRTUAL TABLE mensajes USING fts5(texto, rol UNINDEXED, sesion UNINDEXED, proyecto UNINDEXED, ts UNINDEXED);
  CREATE TABLE importaciones (archivo TEXT PRIMARY KEY, lineas INTEGER NOT NULL);`);
dv.prepare('INSERT INTO memorias (rowid, texto, tags, proyecto, tipo, creado) VALUES (7, ?, ?, ?, ?, ?)')
  .run('Los deploys a preprod son los jueves', 'deploy', conRemote, 'hecho', '2026-10-01T00:00:00Z');
dv.prepare('INSERT INTO mensajes (texto, rol, sesion, proyecto, ts) VALUES (?, ?, ?, ?, ?)').run('cómo migrar', 'user', 's0', '/no/existe', '2026-10-01');
dv.close();
const dm = abrir(vieja);
const lm = operaciones(adaptador(dm));
assert.equal((await lm.buscar({ consulta: 'preprod', proyecto: 'github.com/yo/app' })).memorias[0].id, 7, 'conserva ids y cambia la ruta por la identidad');
assert.equal((await lm.buscar({ consulta: 'migrar', proyecto: '/no/existe' })).mensajes.length, 1, 'rutas que ya no existen quedan igual');
assert.ok(!dm.prepare("SELECT 1 FROM sqlite_master WHERE name = 'memorias'").get(), 'borra las tablas viejas');
dm.close();
abrir(vieja).close(); // reabrir no hace nada

// --- transcript incremental ---
const reg = n => join(tmp, `registro-${n}.json`);
const soloLocal = abrirAlmacen({ db, config: { modo: 'local', historial: 'nube' }, nube: null, rutaRegistro: reg('local') });
const t = join(tmp, 's.jsonl');
let u = 0;
const l = o => JSON.stringify({ uuid: `u-${++u}`, sessionId: 's1', cwd: repo, timestamp: '2026-10-04T10:00:00Z', ...o }) + '\n';
writeFileSync(t, l({ type: 'user', message: { content: 'cómo particionar la tabla Ventas' } }) +
  l({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'Por rango de fecha.' },
    { type: 'tool_use', name: 'Bash', input: { description: 'Listar tablas' } }] } }) +
  l({ type: 'user', isMeta: true, message: { content: 'meta' } }));
assert.equal(await importarTranscript(soloLocal, t), 2);
assert.equal(await importarTranscript(soloLocal, t), 0, 'no duplica');
const ultima = l({ type: 'user', message: { content: 'después de migrar' } });
appendFileSync(t, l({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ruido' }] } }) +
  l({ type: 'user', message: { content: 'gracias, la clave es password=Hunter2024!' } }) + ultima.slice(0, 20));
assert.equal(await importarTranscript(soloLocal, t), 1, 'solo líneas nuevas, sin tool_result ni la línea a medio escribir');
const pRepo = infoProyecto(repo);
assert.equal((await soloLocal.buscar({ consulta: 'particionar', p: pRepo })).mensajes.length, 1);
assert.match((await soloLocal.buscar({ consulta: 'listar tablas' })).mensajes[0].fragmento, /\[Bash\]/);
assert.equal((await soloLocal.buscar({ consulta: 'Hunter2024' })).mensajes.length, 0, 'filtra secretos del historial');
db.prepare('UPDATE importaciones SET bytes = NULL, lineas = 4').run(); // avance en líneas, como en v0.3
appendFileSync(t, ultima.slice(20));
assert.equal(await importarTranscript(soloLocal, t), 1, 'convierte el avance en líneas a bytes y sigue desde ahí');

// Una base que viene de v0.3 (importaciones.lineas NOT NULL sin valor por defecto) registra el avance de los transcripts nuevos.
const dvi = abrir(vieja);
const almVieja = abrirAlmacen({ db: dvi, config: { modo: 'local', historial: 'nube' }, nube: null, rutaRegistro: reg('vieja') });
assert.ok(await importarTranscript(almVieja, t) > 0);
assert.ok(dvi.prepare('SELECT bytes FROM importaciones WHERE archivo = ?').get(t).bytes > 0, 'queda registrado hasta dónde se leyó');
dvi.close();

// --- documentos: troceo por sección ---
assert.equal(tituloDeArchivo('/w/Plan-de-Recuperaci%C3%B3n.md'), 'Plan de Recuperación', 'decodifica nombres de wiki de Azure DevOps');
const frag = trocear('Intro sin título\n# Plan DRP\nTexto\n## RTO y RPO\nRTO 4 horas\n\`\`\`sh\n# esto no es un título\n\`\`\`\n## Vacío\n', 'Plan DRP');
assert.deepEqual(frag.map(f => f.titulo), ['Plan DRP', 'Plan DRP', 'Plan DRP › RTO y RPO', 'Plan DRP › Vacío']);
assert.match(frag[2].texto, /esto no es un título/, 'los # dentro de bloques de código no cortan');
const largo = trocear(Array.from({ length: 30 }, (_, i) => `Párrafo ${i} ` + 'x'.repeat(300)).join('\n\n'), 'Largo');
assert.ok(largo.length > 1 && largo.every(f => f.texto.length <= 4000), 'secciones largas se cortan por párrafo');

// --- documentos: indexado incremental ---
const wiki = join(tmp, 'wiki');
mkdirSync(join(wiki, '03-Operacional'), { recursive: true });
mkdirSync(join(wiki, '.attachments'));
writeFileSync(join(wiki, 'Home.md'), '# Inicio\nBienvenida a la wiki');
writeFileSync(join(wiki, '03-Operacional', 'Recuperaci%C3%B3n-de-base-de-datos.md'),
  '# Restaurar SQL Server\nUsar el backup geo-redundante.\n## Tiempos\nEl RTO objetivo es de 4 horas.');
writeFileSync(join(wiki, '.attachments', 'oculto.md'), 'no indexar');
let r = indexarFuente(db, wiki, 'wiki DRP');
assert.deepEqual([r.archivos, r.actualizados, r.eliminados], [2, 2, 0]);
const d = buscarDocumentos(db, { consulta: 'rto objetivo' });
assert.equal(d.length, 1);
assert.equal(d[0].titulo, '03 Operacional / Recuperación de base de datos › Tiempos');
assert.equal(d[0].nombre, 'wiki DRP');
assert.equal(buscarDocumentos(db, { consulta: 'oculto' }).length, 0, 'ignora carpetas ocultas');
assert.equal((await soloLocal.buscar({ consulta: 'rto', p: { id: '/cualquiera' } })).documentos.length, 1, 'los documentos no se filtran por proyecto');
assert.equal((await soloLocal.buscar({ consulta: 'rto', incluirDocumentos: false })).documentos.length, 0);

r = indexarFuente(db, wiki);
assert.equal(r.actualizados, 0, 'sin cambios no reindexa');
assert.equal(r.nombre, 'wiki DRP', 'conserva el nombre registrado');
writeFileSync(join(wiki, 'Home.md'), '# Inicio\nContactos de escalamiento');
utimesSync(join(wiki, 'Home.md'), new Date(), new Date(Date.now() + 5000));
rmSync(join(wiki, '03-Operacional'), { recursive: true });
r = indexarFuente(db, wiki);
assert.deepEqual([r.actualizados, r.eliminados], [1, 1]);
assert.equal(buscarDocumentos(db, { consulta: 'bienvenida' }).length, 0, 'reemplaza el contenido modificado');
assert.equal(buscarDocumentos(db, { consulta: 'escalamiento' }).length, 1);
assert.equal(buscarDocumentos(db, { consulta: 'rto' }).length, 0, 'quita los archivos borrados');
assert.equal(listarFuentes(db)[0].archivos, 1);
assert.equal(quitarFuente(db, wiki), 1);
assert.equal(listarFuentes(db).length, 0);

// --- nube: el Worker real sobre un D1 falso, servido por HTTP ---
const TOKEN = 'a'.repeat(64);
const env = { DB: d1Falso(new DatabaseSync(':memory:')), TOKEN };
const servidor = createServer(async (req, res) => {
  let cuerpo = '';
  for await (const c of req) cuerpo += c;
  const resp = await worker.fetch(new Request(`http://localhost${req.url}`, {
    method: req.method, headers: { authorization: req.headers.authorization ?? '', 'content-type': 'application/json' },
    body: req.method === 'POST' ? cuerpo : undefined,
  }), env);
  res.writeHead(resp.status, { 'content-type': 'application/json' });
  res.end(await resp.text());
});
await new Promise(ok => servidor.listen(0, '127.0.0.1', ok));
const URL_NUBE = `http://127.0.0.1:${servidor.address().port}`;

await assert.rejects(clienteNube({ url: URL_NUBE, token: 'malo' }).listarProyectos(), /401/, 'sin el token correcto no entra');
await assert.rejects(clienteNube({ url: 'http://127.0.0.1:9', token: TOKEN, espera: 1000 }).listarProyectos(), /No se pudo conectar/);

// Dos "máquinas" con su propia base local, compartiendo la nube.
const configNube = { modo: 'local', historial: 'nube', url: URL_NUBE, token: TOKEN };
const maquinaA = abrirAlmacen({ db: abrir(':memory:'), config: configNube, rutaRegistro: reg('a') });
const maquinaB = abrirAlmacen({ db: abrir(':memory:'), config: configNube, rutaRegistro: reg('b') });
const app = infoProyecto(conRemote);

const g1 = await maquinaA.guardar({ texto: 'El cliente usa Azure SQL; la clave es pwd=Secreta123', tipo: 'hecho', p: app });
assert.deepEqual([typeof g1.id, g1.destino, g1.filtrado], ['number', 'local', true], 'por defecto, local y con filtro');
await maquinaA.agregarMensajes([{ clave: 'm1', p: app, sesion: 's', rol: 'user', ts: '2026-10-05', texto: 'revisar el plan de índices' }]);

let cm = await maquinaA.cambiarModo(app, { modo: 'nube' });
assert.deepEqual([cm.antes, cm.modo, cm.movidos], ['local', 'nube', 2], 'mueve memorias e historial a la nube');
assert.equal((await maquinaA.buscar({ consulta: 'azure', p: app })).memorias[0].id[0], 'n', 'los ids de la nube llevan "n"');
assert.equal((await maquinaA.buscar({ consulta: 'azure', p: app })).memorias.length, 1, 'ya no queda copia local');
assert.equal((await local.buscar({ consulta: 'azure' })).memorias.length, 0);
assert.match((await maquinaA.buscar({ consulta: 'azure', p: app })).memorias[0].texto, /\[SECRETO:clave\]/);

// La máquina B guardó algo en local antes de enterarse; al refrescar el registro lo sube.
const gB = await maquinaB.guardar({ texto: 'Pendiente: revisar índices de Ventas', tipo: 'tarea', p: app });
assert.equal(gB.destino, 'local');
await maquinaB.refrescarRegistro();
assert.equal(maquinaB.ajustes(app).modo, 'nube', 'B se entera por la nube');
assert.equal(await maquinaB.migrarPendientes(), 1);
assert.equal((await maquinaA.recientes({ p: app })).memorias.length, 2, 'A ve lo que guardó B');
assert.equal((await maquinaB.buscar({ consulta: 'plan indices', p: app })).mensajes.length, 1, 'B ve el historial de A');

// Sin filtrar secretos, solo cuando se pide.
cm = await maquinaA.cambiarModo(app, { filtrar_secretos: false });
assert.deepEqual([cm.modo, cm.filtrar, cm.movidos], ['nube', false, 0]);
await maquinaB.refrescarRegistro();
assert.equal((await maquinaB.guardar({ texto: 'token=abcdef123456 de pruebas', p: app })).filtrado, false);

// Búsqueda en todos los proyectos: junta local y nube.
await maquinaA.guardar({ texto: 'Azure DevOps para el proyecto local', p: { id: '/proyecto-local', raiz: '' } });
assert.equal((await maquinaA.buscar({ consulta: 'azure' })).memorias.length, 2);

// Sin conexión: la búsqueda avisa y sigue con lo local.
const sinRed = abrirAlmacen({ db: abrir(':memory:'), config: { ...configNube, url: 'http://127.0.0.1:9' }, rutaRegistro: reg('a') });
const offline = await sinRed.buscar({ consulta: 'azure', p: app });
assert.equal(offline.avisos.length, 1);
await assert.rejects(sinRed.agregarMensajes([{ clave: 'x', p: app, rol: 'user', texto: 'x' }]), /No se pudo conectar/, 'el historial no se pierde: falla y se reintenta');

// .bitacora.json manda sobre el registro.
writeFileSync(join(conRemote, '.bitacora.json'), '{ "modo": "local" }');
assert.equal(maquinaA.ajustes(app).modo, 'local');
await assert.rejects(maquinaA.cambiarModo(app, { modo: 'nube' }), /bitacora\.json/);
rmSync(join(conRemote, '.bitacora.json'));

// Volver a local: trae todo y lo quita de la nube.
cm = await maquinaA.cambiarModo(app, { modo: 'local', filtrar_secretos: true });
assert.deepEqual([cm.modo, cm.movidos, cm.filtroActivado], ['local', 4, true]);
assert.equal((await maquinaA.recientes({ p: app })).memorias.length, 3);
assert.equal((await maquinaA.recientes({ p: app })).memorias.every(m => typeof m.id === 'number'), true);
assert.ok(!(await maquinaA.recientes({ p: app })).memorias.some(m => m.texto.includes('abcdef123456')), 'filtra al volver si se pide');
assert.deepEqual(await clienteNube(configNube).proyectosConDatos(), [], 'no queda nada en la nube');
assert.deepEqual(await clienteNube(configNube).listarProyectos(), []);

// Identidades de v0.4 (/Users/…, /home/…): se juntan en ~/… en la base local, la nube y el registro.
const nubeDirecta = clienteNube(configNube);
const mac = abrirAlmacen({ db: abrir(':memory:'), config: configNube, rutaRegistro: reg('mac') });
await mac.guardar({ texto: 'Los deploys de RN son los jueves', p: { id: '/Users/yo/Proyectos/RN', raiz: '' } });
await nubeDirecta.marcarProyecto({ id: '/home/yo/Proyectos/RN' });
await nubeDirecta.insertar({ tabla: 'memorias', filas: [{ clave: 'l1', proyecto: '/home/yo/Proyectos/RN', tipo: 'nota', creado: '2026-12-01', tags: '', texto: 'RN usa AKS' }] });
const cambios = await mac.normalizarIdentidades();
assert.deepEqual(cambios.map(c => [c.donde, c.desde, c.hacia, c.filas]),
  [['local', '/Users/yo/Proyectos/RN', '~/Proyectos/RN', 1], ['nube', '/home/yo/Proyectos/RN', '~/Proyectos/RN', 1]]);
assert.deepEqual((await nubeDirecta.listarProyectos()).map(x => x.id), ['~/Proyectos/RN'], 'el registro de la nube también');
assert.equal((await nubeDirecta.buscar({ consulta: 'AKS' })).memorias[0].proyecto, '~/Proyectos/RN', 'el índice sigue encontrando lo renombrado');
assert.deepEqual(await mac.normalizarIdentidades(), [], 'repetirlo no cambia nada');

// Con modo local solo sube lo registrado en la nube; con modo nube por defecto, sube y registra todo lo demás.
await mac.guardar({ texto: 'Nota de otro repo', p: { id: 'github.com/yo/otro', raiz: '' } });
await mac.refrescarRegistro();
assert.equal(await mac.migrarPendientes(), 1);
const macNube = abrirAlmacen({ db: mac.db, config: { ...configNube, modo: 'nube' }, rutaRegistro: reg('mac') });
assert.equal(await macNube.migrarPendientes(), 1);
assert.deepEqual((await nubeDirecta.listarProyectos()).map(x => x.id).sort(), ['github.com/yo/otro', '~/Proyectos/RN']);
assert.deepEqual(await mac.db.prepare('SELECT count(*) AS n FROM memorias_datos').get().n, 0, 'no queda nada en local');
for (const id of ['github.com/yo/otro', '~/Proyectos/RN']) {
  await nubeDirecta.borrarProyecto({ proyecto: id });
  await nubeDirecta.desmarcarProyecto({ id });
}

// --- servidor MCP por stdio, con la nube configurada ---
const tmpSrv = join(tmp, 'srv');
mkdirSync(tmpSrv);
const envSrv = { ...process.env, BITACORA_DB: join(tmpSrv, 'm.db'), CLAUDE_PROJECT_DIR: join(repo, 'src'), BITACORA_URL: URL_NUBE, BITACORA_TOKEN: TOKEN,
  BITACORA_CONFIG: join(tmpSrv, 'config.json'), BITACORA_NOTAS: join(tmpSrv, 'notas') };
const srv = spawn(process.execPath, ['--no-warnings', 'server.js'], { env: envSrv });
const pendientes = new Map();
let buf = '';
srv.stdout.on('data', x => {
  buf += x;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    pendientes.get(m.id)?.(m); pendientes.delete(m.id);
  }
});
let n = 0;
const rpc = (method, params) => new Promise(ok => { const id = ++n; pendientes.set(id, ok);
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const llamar = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result.content[0].text;

const ini = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } });
assert.equal(ini.result.serverInfo.name, 'bitacora');
srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
assert.equal((await rpc('tools/list')).result.tools.length, 14);
assert.match(await llamar('bitacora_guardar', { texto: 'El PO prioriza el módulo de contratos', tipo: 'decision' }), /#1 guardada en local/);
assert.match(await llamar('bitacora_buscar', { consulta: 'contratos' }), /\[decision\].*módulo de contratos/);
assert.match(await llamar('bitacora_buscar', { consulta: 'contratos', proyecto: '/otro' }), /Memorias \(0\)/);
assert.match(await llamar('bitacora_recientes', {}), /#1/);
await llamar('bitacora_guardar', { texto: 'Otra de contratos, más nueva' });
assert.equal(await llamar('bitacora_marcar', { ids: [1, '#99'], accion: 'fijar' }), 'Memoria #1: fijada.\nNo existe la memoria #99.');
assert.match(await llamar('bitacora_recientes', {}), /^#1 \[decision\] \(fijada\)[\s\S]*#2 /);
await llamar('bitacora_marcar', { ids: [2], accion: 'archivar' });
assert.ok(!/#2 /.test(await llamar('bitacora_recientes', {})));
assert.match(await llamar('bitacora_recientes', { archivadas: true }), /^#2 \[nota\] \(archivada\)[^\n]*$/);
assert.match(await llamar('bitacora_buscar', { consulta: 'contratos' }), /#1 [\s\S]*#2 \[nota\] \(archivada\)/, 'al buscar sale, al final');
assert.match(await llamar('bitacora_marcar', { ids: [], accion: 'fijar' }), /^Error: /);
await llamar('bitacora_olvidar', { id: 2 });
assert.match(await llamar('bitacora_recientes', { proyecto: join(repo, 'src', 'api') }), /#1/, 'subcarpeta resuelve al proyecto');
assert.match(await llamar('bitacora_modo', {}), /en local, con filtro de secretos \(según por defecto\)[\s\S]*Proyectos en la nube \(0\)/);
assert.match(await llamar('bitacora_modo', { modo: 'nube', filtrar_secretos: false }), /en la nube, SIN filtro de secretos\.\nSe movieron 1 filas/);
assert.match(await llamar('bitacora_recientes', {}), /#n\d+ \[decision\] \(fijada\)/, 'al moverse a la nube sigue fijada');
assert.match(await llamar('bitacora_guardar', { texto: 'password=abc123456' }), /#n\d+ guardada en la nube\.$/);
const idNube = /#(n\d+)/.exec(await llamar('bitacora_buscar', { consulta: 'abc123456' }))[1];
assert.match(await llamar('bitacora_olvidar', { id: idNube }), /borrada/);
assert.match(await llamar('bitacora_modo', { modo: 'local' }), /en local[\s\S]*Se movieron 1 filas/);
writeFileSync(join(wiki, 'Arquitectura.md'), '# Arquitectura\nLos backends usan Serilog.');
assert.match(await llamar('bitacora_indexar', { ruta: wiki, nombre: 'wiki' }), /✓ wiki: 2 archivos, 2 indexados[\s\S]*Fuentes registradas \(1\)/);
assert.match(await llamar('bitacora_buscar', { consulta: 'serilog' }), /## Documentos \(1\)\nArquitectura · wiki/);
assert.match(await llamar('bitacora_indexar', { ruta: join(tmp, 'no-existe') }), /^Error: /);
assert.match(await llamar('bitacora_nota_organizar', { accion: 'crear_proyecto', ruta: 'Demo' }), /Proyecto creado/);
await llamar('bitacora_nota_escribir', { ruta: 'Demo/Idea', accion: 'crear', texto: 'Un ornitorrinco' });
assert.match(await llamar('bitacora_nota_leer', { ruta: 'idea' }), /ornitorrinco/);
assert.match(await llamar('bitacora_buscar', { consulta: 'ornitorrinco' }), /## Documentos \(1\)/, 'lo escrito se encuentra al tiro');
// Con las notas en línea, bitacora_buscar también las encuentra, sin repetir la copia de la carpeta.
writeFileSync(join(tmpSrv, 'config.json'), JSON.stringify({ notas_nube: true }));
await nubeDirecta.notasEscribir({ ruta: 'Demo/Idea.md', texto: 'Un ornitorrinco en línea' });
assert.match(await llamar('bitacora_buscar', { consulta: 'ornitorrinco' }), /## Notas en línea \(1\)\nDemo\/Idea\.md\n {2}Un ornitorrinco en línea\n\n## Documentos \(0\)/);
rmSync(join(tmpSrv, 'config.json'));
assert.match(await llamar('bitacora_nota_leer', { ruta: 'nada' }), /^Error: No existe la nota/);
assert.equal((await rpc('tools/call', { name: 'nada' })).error.code, -32602);
assert.ok(existsSync(join(tmpSrv, 'proyectos.json')), 'el registro queda junto a la base');
srv.kill();
servidor.close();
rmSync(tmp, { recursive: true });
console.log('✔ todas las pruebas pasaron');
