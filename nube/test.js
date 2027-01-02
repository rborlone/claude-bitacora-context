// Pruebas de las notas en la nube: sincronización entre dos equipos por el Worker real, app en línea y acceso.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { d1Falso } from './d1-falso.js';

const tmp = mkdtempSync(join(tmpdir(), 'notas-nube-'));
process.env.BITACORA_DB = join(tmp, 'x.db');
const api = (await import('./worker.js')).default;
const { adaptadorD1 } = await import('./worker.js');
const web = (await import('./web.js')).default;
const { clienteNube } = await import('../nube.js');
const { abrirBoveda } = await import('../notas/boveda.js');
const { bovedaD1 } = await import('../notas/notas-d1.js');
const { crearSincronizador } = await import('../notas/sincronizar.js');
const { filtrarSecretos } = await import('../secretos.js');

const remota = new DatabaseSync(':memory:');
const DB = d1Falso(remota);
const TOKEN = 't'.repeat(40);
const servidor = createServer(async (req, res) => {
  const partes = []; for await (const p of req) partes.push(p);
  const r = await api.fetch(new Request(`http://x${req.url}`, { method: req.method, headers: req.headers, body: Buffer.concat(partes) }), { DB, TOKEN });
  res.writeHead(r.status, { 'content-type': 'application/json' }).end(await r.text());
});
await new Promise(ok => servidor.listen(0, '127.0.0.1', ok));
const nube = clienteNube({ url: `http://127.0.0.1:${servidor.address().port}`, token: TOKEN });

function equipo(nombre) {
  const dir = join(tmp, nombre);
  const boveda = abrirBoveda(dir);
  const sinc = crearSincronizador({ db: new DatabaseSync(':memory:'), boveda, nube, equipo: nombre, tieneSecretos: t => filtrarSecretos(t) !== t });
  return {
    dir, boveda, sinc,
    leer: r => readFileSync(join(dir, r), 'utf8'),
    poner: (r, t) => { mkdirSync(join(dir, r, '..'), { recursive: true }); writeFileSync(join(dir, r), t); },
    quitar: r => rmSync(join(dir, r), { recursive: true }),
    hay: r => existsSync(join(dir, r)),
  };
}
const mac = equipo('mac'), linux = equipo('linux');
const todos = async () => { for (let i = 0; i < 3; i++) { await mac.sinc(); await linux.sinc(); } };

// --- sincronizar ---
mac.poner('Inicio.md', '# Inicio\r\n[[P/Plan]]\r\n');
mac.poner('P/Plan.md', 'plan');
mac.poner('P/Clave.md', 'password=Sup3rS3creta!');
mac.poner('Cliente/Privada.md', 'no sale de aquí');
mac.poner('Cliente/.bitacora.json', '{ "modo": "local" }');
let r = await mac.sinc();
assert.equal(r.subidas, 2);
assert.match(r.avisos.join(), /P\/Clave\.md: no se subió porque parece tener una contraseña/);
assert.equal((await linux.sinc()).bajadas, 2);
assert.equal(linux.leer('Inicio.md'), '# Inicio\r\n[[P/Plan]]\r\n', 'idéntica, con sus saltos de línea');
assert.ok(!linux.hay('P/Clave.md') && !linux.hay('Cliente'));
await linux.sinc();
assert.equal(await linux.sinc(), null, 'sin cambios no hace nada');

linux.poner('P/Plan.md', 'plan v2');
await todos();
assert.equal(mac.leer('P/Plan.md'), 'plan v2');

mac.poner('P/Plan.md', 'desde el mac'); linux.poner('P/Plan.md', 'desde linux');
await todos();
const copias = d => readdirSync(join(d, 'P')).filter(f => f.includes('conflicto'));
assert.equal(mac.leer('P/Plan.md'), 'desde el mac');
assert.equal(linux.leer('P/Plan.md'), 'desde el mac');
assert.match(copias(linux.dir)[0], /^Plan \(conflicto linux /);
assert.equal(linux.leer(`P/${copias(linux.dir)[0]}`), 'desde linux', 'no se pierde ninguna versión');
assert.deepEqual(copias(mac.dir), copias(linux.dir), 'la copia llega a los dos');

mac.quitar(`P/${copias(mac.dir)[0]}`);
await todos();
assert.equal(copias(linux.dir).length, 0);
assert.equal(readdirSync(join(linux.dir, '.papelera')).length, 1, 'lo borrado en otro equipo queda en la papelera');

mac.quitar('P/Plan.md'); linux.poner('P/Plan.md', 'editada mientras la borraban');
await todos();
assert.equal(mac.leer('P/Plan.md'), 'editada mientras la borraban', 'editar gana a borrar');

linux.boveda.mover({ desde: 'P/Plan.md', hacia: 'P/PLAN.md' });
await todos();
assert.ok(readdirSync(join(mac.dir, 'P')).includes('PLAN.md') && !readdirSync(join(mac.dir, 'P')).includes('Plan.md'), 'cambio de mayúsculas');
assert.equal(mac.leer('P/PLAN.md'), 'editada mientras la borraban');

// Una carpeta que aparece vacía no borra todo en la nube.
rmSync(linux.dir, { recursive: true }); mkdirSync(linux.dir);
r = await linux.sinc();
assert.match(r.avisos.join(), /Faltan 2 de 2 notas/);
assert.equal((await nube.notasLista()).filter(n => !n.borrada).length, 2);
await linux.sinc({ confirmarBorrados: true });
assert.equal((await nube.notasLista()).filter(n => !n.borrada).length, 0);
await mac.sinc();
assert.ok(!mac.hay('Inicio.md') && mac.hay('P/Clave.md') && mac.hay('Cliente/Privada.md'));

await assert.rejects(nube.notasEscribir({ ruta: '../x.md', texto: '' }), /400/);
await assert.rejects(nube.notasEscribir({ ruta: 'a.md', texto: 'x'.repeat(900_001) }), /413/);

// --- las mismas operaciones, en disco y en D1 ---
const disco = abrirBoveda(join(tmp, 'disco'));
const enD1 = bovedaD1(adaptadorD1(DB));
remota.exec('DELETE FROM notas_archivos');
for (const b of [disco, enD1]) {
  const falla = (estado, f) => assert.rejects(async () => f(), e => e.estado === estado);
  const texto = async ruta => (await b.leer(ruta)).texto;
  await b.crearProyecto({ nombre: 'A' });
  await b.crear({ ruta: 'A/docs/Uso', texto: '[[Inicio]] [volver](../Inicio.md) ![f](img/f.png) #guía\nUn unicornio' });
  await b.crear({ ruta: 'B/Otra.md', texto: 'Ver [[Uso|uso]] y [[A/Inicio]]' });
  await falla(409, () => b.crear({ ruta: 'A/docs/Uso.md' }));
  await falla(409, () => b.crearProyecto({ nombre: 'A' }));
  await falla(400, () => b.crear({ ruta: '../x' }));
  await falla(400, () => b.crear({ ruta: 'a[b]' }));
  await falla(404, () => b.leer('nada.md'));
  assert.deepEqual((await b.leer('A/docs/Uso.md')).entrantes, [{ ruta: 'B/Otra.md', lineas: ['Ver [[Uso|uso]] y [[A/Inicio]]'] }]);
  assert.deepEqual((await b.buscar({ consulta: 'UNICORNIO' })).map(x => [x.ruta, x.linea]), [['A/docs/Uso.md', 'Un unicornio']]);
  assert.equal((await b.buscar({ consulta: '#guia', proyecto: 'A' })).length, 1);
  assert.equal((await b.buscar({ consulta: '#guia', proyecto: 'B' })).length, 0);
  assert.equal((await b.mover({ desde: 'A/docs/Uso.md', hacia: 'B/Manual' })).corregidas, 2);
  assert.equal(await texto('B/Manual.md'), '[[Inicio]] [volver](../A/Inicio.md) ![f](../A/docs/img/f.png) #guía\nUn unicornio', 'la imagen sigue apuntando al mismo lugar');
  assert.equal(await texto('B/Otra.md'), 'Ver [[Manual|uso]] y [[A/Inicio]]');
  await b.mover({ desde: 'A', hacia: 'Alfa' });
  assert.equal(await texto('B/Otra.md'), 'Ver [[Manual|uso]] y [[Alfa/Inicio]]');
  await falla(409, () => b.mover({ desde: 'Alfa', hacia: 'B' }));
  await falla(400, () => b.mover({ desde: 'Alfa', hacia: 'Alfa/x' }));
  await b.mover({ desde: 'B/Otra.md', hacia: 'B/OTRA.md' });
  const n = await b.leer('B/OTRA.md');
  await b.guardar({ ...n, texto: 'nuevo' });
  await falla(409, () => b.guardar({ ...n, texto: 'viejo' }));
  await b.borrar({ ruta: 'B' });
  const a = await b.arbol();
  assert.deepEqual(a.notas.map(x => x.ruta), ['Alfa/Inicio.md']);
  assert.ok(a.carpetas.includes('Alfa') && !a.carpetas.includes('B'));
  await b.crear({ ruta: 'B/OTRA.md', texto: 'renace' });
}
// Si las notas cambian mientras se mueve algo, no queda a medias.
const ad = adaptadorD1(DB);
const interferido = bovedaD1({ ...ad, lote: async s => { remota.exec("UPDATE notas_archivos SET rev = rev + 100 WHERE ruta = 'B/OTRA.md'"); return ad.lote(s); } });
await assert.rejects(interferido.mover({ desde: 'Alfa', hacia: 'Z' }), e => e.estado === 409);
assert.ok((await enD1.arbol()).notas.some(n => n.ruta === 'Alfa/Inicio.md'));

// --- app en línea: un navegador de mentira y un Google de mentira ---
const ORIGEN = 'https://n.workers.dev';
const env = { DB, GOOGLE_ID: 'mi-app', GOOGLE_SECRETO: 'secreto', ADMIN: 'Jefa@x.cl', ASSETS: { fetch: async () => new Response('interfaz') } };
const fetchReal = globalThis.fetch;
let respuestaGoogle, pedidoGoogle;
globalThis.fetch = async (u, o) => {
  assert.equal(String(u), 'https://oauth2.googleapis.com/token');
  pedidoGoogle = o.body;
  return respuestaGoogle();
};
class Navegador {
  galletas = new Map();
  async pedir(ruta, { metodo = 'GET', datos, cabeceras = { 'x-bitacora-token': 'en-linea' } } = {}) {
    const r = await web.fetch(new Request(ORIGEN + ruta, {
      method: metodo, headers: { ...cabeceras, cookie: [...this.galletas].map(([k, v]) => `${k}=${v}`).join('; ') },
      body: datos === undefined ? undefined : JSON.stringify(datos),
    }), env);
    for (const g of r.headers.getSetCookie()) {
      assert.match(g, /^__Host-.*; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=\d+$/);
      const [k, v] = g.split(';')[0].split('=');
      if (/Max-Age=0$/.test(g)) this.galletas.delete(k); else this.galletas.set(k, v);
    }
    return r;
  }
  async entrar(email, { cambios = {}, vuelta = {} } = {}) {
    const ida = new URL((await this.pedir('/entrar')).headers.get('location'));
    assert.equal(ida.origin, 'https://accounts.google.com');
    assert.equal(ida.searchParams.get('redirect_uri'), `${ORIGEN}/entrar/google`);
    const datos = { iss: 'https://accounts.google.com', aud: 'mi-app', exp: Date.now() / 1000 + 60, nonce: ida.searchParams.get('nonce'), sub: `sub-${email.toLowerCase()}`, email, email_verified: true, ...cambios };
    respuestaGoogle = () => Response.json({ id_token: `x.${Buffer.from(JSON.stringify(datos)).toString('base64url')}.x` });
    return this.pedir(`/entrar/google?${new URLSearchParams({ code: 'c', state: ida.searchParams.get('state'), ...vuelta })}`);
  }
  async api(metodo, ruta, datos) {
    const r = await this.pedir(ruta, { metodo, datos });
    return { estado: r.status, ...(await r.json().then(j => (Array.isArray(j) ? { lista: j } : j))) };
  }
}
const estados = async (n, casos) => { for (const [estado, ...a] of casos) assert.equal((await n.api(...a)).estado, estado, `${estado} ${JSON.stringify(a)}`); };
await DB.batch(['notas_archivos'].map(t => DB.prepare(`DELETE FROM ${t}`)));

// Login
const jefa = new Navegador();
assert.match(await (await jefa.pedir('/')).text(), /Entrar con Google/);
await estados(jefa, [[401, 'GET', '/api/arbol'], [401, 'GET', '/api/personas'], [401, 'POST', '/api/borrar', { ruta: 'A' }]]);
let e = await jefa.entrar('jefa@x.cl');
assert.equal(e.status, 302);
assert.equal(pedidoGoogle.get('client_secret'), 'secreto');
assert.ok(pedidoGoogle.get('code_verifier').length >= 43);
assert.ok(jefa.galletas.has('__Host-sesion') && !jefa.galletas.has('__Host-entrada'));
assert.equal(await (await jefa.pedir('/')).text(), 'interfaz');
assert.equal((await jefa.api('GET', '/api/arbol')).yo.general, true);
assert.ok(!JSON.stringify((await DB.prepare('SELECT * FROM sesiones').all()).results).includes(jefa.galletas.get('__Host-sesion')), 'en la base solo queda el hash');
for (const [que, op] of Object.entries({
  'otra app': { cambios: { aud: 'otra' } }, 'otro emisor': { cambios: { iss: 'https://malo.cl' } }, vencido: { cambios: { exp: 1 } },
  'otro intento': { cambios: { nonce: 'x' } }, 'sin nonce': { cambios: { nonce: undefined } }, 'sin verificar': { cambios: { email_verified: false } },
  'verificado como texto': { cambios: { email_verified: 'false' } }, 'estado ajeno': { vuelta: { state: 'x' } }, 'sin código': { vuelta: { code: '' } },
  'otra cuenta con el mismo correo': { cambios: { sub: 'otro' } },
})) {
  const n = new Navegador();
  assert.equal((await n.entrar('jefa@x.cl', op)).status, 403, que);
  assert.ok(!n.galletas.has('__Host-sesion'), que);
}
const extrana = new Navegador();
e = await extrana.entrar('"<b>extraña"@x.cl');
assert.equal(e.status, 403);
assert.ok(!(await e.text()).includes('<b>'), 'escapa el correo');
assert.equal((await jefa.pedir('/api/arbol', { cabeceras: {} })).status, 403, 'exige la cabecera propia');
for (const falta of ['GOOGLE_ID', 'GOOGLE_SECRETO', 'ADMIN']) {
  for (const ruta of ['/', '/api/arbol']) assert.equal((await web.fetch(new Request(ORIGEN + ruta), { ...env, [falta]: '' })).status, 503);
}

// Roles
const nota = (ruta, texto) => jefa.api('POST', '/api/nota', { ruta, texto });
for (const nombre of ['A', 'B', 'Secreto']) assert.equal((await jefa.api('POST', '/api/proyecto', { nombre })).estado, 200);
await nota('A/Uno.md', 'uno [[Plan]] zafiro #comun'); await nota('B/Dos.md', '[[A/Uno]] zafiro');
await nota('Secreto/Plan.md', 'zafiro #oculta [[A/Uno]]'); await nota('Suelta.md', 'zafiro [[A/Uno]]');
await estados(jefa, [
  [200, 'POST', '/api/permiso', { correo: 'Ana@x.cl', proyecto: 'A', rol: 'admin' }], [200, 'POST', '/api/permiso', { correo: 'eva@x.cl', proyecto: 'A', rol: 'editor' }],
  [200, 'POST', '/api/permiso', { correo: 'eva@x.cl', proyecto: 'B', rol: 'editor' }],
  [404, 'POST', '/api/permiso', { correo: 'eva@x.cl', proyecto: 'Nada', rol: 'editor' }], [400, 'POST', '/api/permiso', { correo: 'eva', proyecto: 'A', rol: 'editor' }],
  [400, 'POST', '/api/permiso', { correo: 'eva@x.cl', proyecto: 'A', rol: 'dios' }], [400, 'POST', '/api/general', { correo: 'jefa@x.cl', general: false }],
  [400, 'POST', '/api/quitar-persona', { correo: 'jefa@x.cl' }],
]);
const ana = new Navegador(), eva = new Navegador();
assert.equal((await ana.entrar('ana@x.cl')).status, 302);
assert.equal((await eva.entrar('eva@x.cl')).status, 302);

let a = await ana.api('GET', '/api/arbol');
assert.deepEqual([a.carpetas, a.notas.map(n => n.ruta).sort(), a.yo], [['A'], ['A/Inicio.md', 'A/Uno.md'], { correo: 'ana@x.cl', general: false, administra: ['A'] }]);
assert.deepEqual((await ana.api('GET', '/api/buscar?q=zafiro')).lista.map(x => x.ruta), ['A/Uno.md']);
assert.deepEqual((await ana.api('GET', '/api/buscar?q=zafiro&proyecto=Secreto')).lista, []);
assert.deepEqual((await ana.api('GET', '/api/nota?ruta=A/Uno.md')).entrantes, [], 'no revela qué notas ajenas la enlazan');
assert.deepEqual((await eva.api('GET', '/api/nota?ruta=A/Uno.md')).entrantes.map(x => x.ruta), ['B/Dos.md']);
const pares = async n => (await n.api('GET', '/api/grafo')).enlaces.map(x => `${x.desde}>${x.hacia}`).sort();
assert.deepEqual(await pares(jefa), ['A/Uno.md>Secreto/Plan.md', 'B/Dos.md>A/Uno.md', 'Suelta.md>A/Uno.md']);
assert.deepEqual(await pares(eva), ['B/Dos.md>A/Uno.md']);
assert.deepEqual(await ana.api('GET', '/api/grafo'), { estado: 200, enlaces: [], faltan: [{ desde: 'A/Uno.md', destino: 'Plan' }] }, 'el grafo no revela que existe una nota ajena');
await estados(new Navegador(), [[401, 'GET', '/api/grafo']]);
for (const n of [ana, eva]) {
  await estados(n, [
    [403, 'GET', '/api/nota?ruta=Secreto/Plan.md'], [403, 'GET', '/api/nota?ruta=Secreto/NoExiste.md'], [403, 'GET', '/api/nota?ruta=Suelta.md'],
    [400, 'GET', '/api/nota?ruta=A/../Secreto/Plan.md'], [400, 'GET', '/api/nota'],
    [403, 'PUT', '/api/nota', { ruta: 'Secreto/Plan.md', texto: 'x', version: 'x' }], [403, 'POST', '/api/nota', { ruta: 'Secreto/x.md', texto: '' }],
    [403, 'POST', '/api/nota', { ruta: 'suelta2.md', texto: '' }], [403, 'POST', '/api/nota', { ruta: 'Nuevo/x.md', texto: '' }], [403, 'POST', '/api/nota', { ruta: 'constructor/x.md' }],
    [403, 'POST', '/api/carpeta', { ruta: 'Nuevo' }], [403, 'POST', '/api/proyecto', { nombre: 'Nuevo' }],
    [403, 'POST', '/api/mover', { desde: 'A/Uno.md', hacia: 'Secreto/Uno.md' }], [403, 'POST', '/api/mover', { desde: 'Secreto/Plan.md', hacia: 'A/Plan.md' }],
    [403, 'POST', '/api/mover', { desde: 'A', hacia: 'Mio' }], [403, 'POST', '/api/mover', { desde: 'A/Uno.md', hacia: 'Uno.md' }],
    [403, 'POST', '/api/borrar', { ruta: 'A' }], [403, 'POST', '/api/borrar', { ruta: 'Secreto' }],
    [403, 'POST', '/api/general', { correo: 'eva@x.cl', general: true }], [403, 'POST', '/api/quitar-persona', { correo: 'eva@x.cl' }],
    [403, 'POST', '/api/permiso', { correo: 'eva@x.cl', proyecto: 'Secreto', rol: 'editor' }], [403, 'POST', '/api/permiso', { correo: 'eva@x.cl', proyecto: 'A', rol: 'admin' }],
    [403, 'POST', '/api/permiso', { correo: 'ana@x.cl', proyecto: 'A', rol: 'editor' }], [403, 'POST', '/api/permiso', { correo: 'eva@x.cl', rol: 'editor' }],
  ]);
}
// La administradora de A agrega y quita editores, solo ahí, y no ve los permisos de otros proyectos.
await estados(eva, [[403, 'GET', '/api/personas'], [403, 'POST', '/api/permiso', { correo: 'leo@x.cl', proyecto: 'A', rol: 'editor' }]]);
await estados(ana, [[200, 'POST', '/api/permiso', { correo: 'leo@x.cl', proyecto: 'A', rol: 'editor' }]]);
let p = await ana.api('GET', '/api/personas');
assert.deepEqual(p.proyectos, ['A']);
assert.deepEqual(p.personas.map(x => [x.correo, x.permisos.map(y => `${y.proyecto}:${y.rol}`).join()]).sort(), [['ana@x.cl', 'A:admin'], ['eva@x.cl', 'A:editor'], ['leo@x.cl', 'A:editor']]);

// Renombrar corrige también los enlaces de proyectos que no ve, pero no escribe nombres ajenos en las notas propias.
assert.equal((await ana.api('POST', '/api/mover', { desde: 'A/Uno.md', hacia: 'A/Plan.md' })).corregidas, 0);
assert.equal((await ana.api('GET', '/api/nota?ruta=A/Plan.md')).texto, 'uno [[Plan]] zafiro #comun');
assert.equal((await jefa.api('GET', '/api/nota?ruta=Secreto/Plan.md')).texto, 'zafiro #oculta [[A/Plan]]');

// Al renombrar un proyecto sus permisos lo siguen; al borrarlo, desaparecen y no reviven con el nombre.
await estados(jefa, [[200, 'POST', '/api/mover', { desde: 'A', hacia: 'Alfa' }]]);
assert.deepEqual((await ana.api('GET', '/api/arbol')).yo.administra, ['Alfa']);
await estados(jefa, [[200, 'POST', '/api/borrar', { ruta: 'B' }], [200, 'POST', '/api/proyecto', { nombre: 'B' }]]);
assert.deepEqual((await eva.api('GET', '/api/arbol')).carpetas, ['Alfa']);

// Quitar el acceso tiene efecto en la siguiente petición, aunque la sesión siga abierta.
const rev = (await eva.api('GET', '/api/revision')).rev;
await estados(jefa, [[200, 'POST', '/api/permiso', { correo: 'eva@x.cl', proyecto: 'B', rol: 'editor' }]]);
assert.notEqual((await eva.api('GET', '/api/revision')).rev, rev, 'la app abierta se entera del cambio');
await estados(jefa, [[200, 'POST', '/api/permiso', { correo: 'eva@x.cl', proyecto: 'B', rol: null }]]);
await estados(ana, [[200, 'POST', '/api/permiso', { correo: 'eva@x.cl', proyecto: 'Alfa', rol: null }]]);
await estados(eva, [[401, 'GET', '/api/arbol']]);
assert.equal((await eva.entrar('eva@x.cl')).status, 403);
await estados(jefa, [[200, 'POST', '/api/general', { correo: 'ana@x.cl', general: true }]]);
await estados(ana, [[200, 'GET', '/api/nota?ruta=Secreto/Plan.md'], [400, 'POST', '/api/quitar-persona', { correo: 'jefa@x.cl' }]]);
await estados(jefa, [[200, 'POST', '/api/quitar-persona', { correo: 'ana@x.cl' }]]);
await estados(ana, [[401, 'GET', '/api/arbol']]);

// --- historial ---
const pasar = min => remota.exec(`UPDATE notas_historial SET desde = strftime('%Y-%m-%dT%H:%M:%fZ', desde, '-${min} minutes'), hasta = strftime('%Y-%m-%dT%H:%M:%fZ', hasta, '-${min} minutes')`);
const historial = async (n, ruta) => (await n.api('GET', `/api/historial?ruta=${encodeURIComponent(ruta)}`)).versiones;
const resumen = async (n, ruta) => (await historial(n, ruta)).map(v => `${v.accion}:${v.autor}`);
const editar = async (n, ruta, texto) => { const v = await n.api('GET', `/api/nota?ruta=${encodeURIComponent(ruta)}`); assert.equal((await n.api('PUT', '/api/nota', { ruta, texto, version: v.version })).estado, 200); };
for (const nombre of ['H', 'Otro']) await jefa.api('POST', '/api/proyecto', { nombre });
for (const [correo, proyecto] of [['eva@x.cl', 'H'], ['ana@x.cl', 'Otro']]) await jefa.api('POST', '/api/permiso', { correo, proyecto, rol: 'editor' });
await ana.entrar('ana@x.cl'); await eva.entrar('eva@x.cl');
await nota('H/N.md', 'uno');
await editar(jefa, 'H/N.md', 'uno dos');
assert.deepEqual(await resumen(eva, 'H/N.md'), ['crear:jefa@x.cl'], 'lo seguido de una persona se junta');
await editar(eva, 'H/N.md', 'uno dos tres');
await editar(eva, 'H/N.md', `largo ${'x'.repeat(500)}`);
await editar(eva, 'H/N.md', 'x');
assert.deepEqual(await resumen(eva, 'H/N.md'), ['editar:eva@x.cl', 'editar:eva@x.cl', 'crear:jefa@x.cl'], 'borrar buena parte del texto deja una versión aparte');
pasar(11);
await editar(eva, 'H/N.md', 'x y');
assert.equal((await historial(eva, 'H/N.md')).length, 4, 'a los 10 minutos empieza otra');
const vs = await historial(eva, 'H/N.md');
const conLargo = await eva.api('GET', `/api/version?ruta=H/N.md&id=${vs[2].id}`);
assert.ok(conLargo.texto.startsWith('largo')); assert.equal(conLargo.anterior, 'uno dos');
// Un guardado con conflicto no deja rastro.
await estados(eva, [[409, 'PUT', '/api/nota', { ruta: 'H/N.md', texto: 'z', version: 'vieja' }], [409, 'POST', '/api/nota', { ruta: 'H/N.md', texto: 'z' }],
  [409, 'POST', '/api/restaurar', { ruta: 'H/N.md', id: vs[2].id, version: 'vieja' }], [404, 'POST', '/api/restaurar', { ruta: 'H/N.md', id: 'x', version: null }]]);
assert.equal((await historial(eva, 'H/N.md')).length, 4);
let vig = (await eva.api('GET', '/api/nota?ruta=H/N.md')).version;
await estados(eva, [[200, 'POST', '/api/restaurar', { ruta: 'H/N.md', id: vs[2].id, version: vig }]]);
assert.ok((await eva.api('GET', '/api/nota?ruta=H/N.md')).texto.startsWith('largo'));
assert.equal((await resumen(eva, 'H/N.md'))[0], 'restaurar:eva@x.cl');
// Nadie llega por el historial a lo que no ve, ni usando el id de otra nota.
const idH = vs[2].id;
await estados(ana, [[403, 'GET', '/api/historial?ruta=H/N.md'], [403, 'GET', `/api/version?ruta=H/N.md&id=${idH}`], [404, 'GET', `/api/version?ruta=Otro/Inicio.md&id=${idH}`],
  [403, 'POST', '/api/restaurar', { ruta: 'H/N.md', id: idH, version: null }], [404, 'POST', '/api/restaurar', { ruta: 'Otro/Nueva.md', id: idH, version: null }]]);
await estados(new Navegador(), [[401, 'GET', '/api/historial?ruta=H/N.md'], [401, 'GET', '/api/borradas']]);
// Borrar y recuperar.
await estados(eva, [[200, 'POST', '/api/borrar', { ruta: 'H/N.md' }]]);
assert.deepEqual((await eva.api('GET', '/api/borradas')).lista.map(b => [b.ruta, b.autor]), [['H/N.md', 'eva@x.cl']]);
assert.deepEqual((await ana.api('GET', '/api/borradas')).lista, []);
await estados(eva, [[200, 'POST', '/api/restaurar', { ruta: 'H/N.md', id: idH, version: null }]]);
assert.deepEqual((await eva.api('GET', '/api/borradas')).lista, []);
assert.deepEqual((await resumen(eva, 'H/N.md')).slice(0, 2), ['restaurar:eva@x.cl', 'borrar:eva@x.cl']);
// Al mover dentro del proyecto, el historial sigue a la nota; a otro proyecto, lo anterior queda para la administradora.
let cuantas = (await historial(eva, 'H/N.md')).length;
await estados(eva, [[200, 'POST', '/api/mover', { desde: 'H/N.md', hacia: 'H/sub/M.md' }]]);
let vh = await historial(eva, 'H/sub/M.md');
assert.deepEqual([vh.length, vh[0].accion, vh[0].detalle], [cuantas + 1, 'mover', 'H/N.md']);
await jefa.api('POST', '/api/nota', { ruta: 'H/sub/Vieja.md', texto: 'reservado' }); await jefa.api('POST', '/api/borrar', { ruta: 'H/sub/Vieja.md' });
await estados(jefa, [[200, 'POST', '/api/mover', { desde: 'H/sub', hacia: 'Otro/sub' }]]);
vh = await historial(ana, 'Otro/sub/M.md');
assert.deepEqual([vh.length, vh[0].accion, vh[0].detalle, vh[0].conTexto], [1, 'mover', null, true]);
assert.equal((await ana.api('GET', `/api/version?ruta=Otro/sub/M.md&id=${vh[0].id}`)).anterior, null);
await estados(ana, [[404, 'GET', `/api/version?ruta=Otro/sub/M.md&id=${idH}`]]);
assert.deepEqual((await ana.api('GET', '/api/borradas')).lista, []);
assert.equal((await historial(jefa, 'Otro/sub/M.md')).length, cuantas + 2);
// El historial también sigue al proyecto; si se borra y se crea otro igual, lo anterior no lo ven sus editores.
await editar(ana, 'Otro/Inicio.md', 'plan reservado');
await estados(jefa, [[200, 'POST', '/api/mover', { desde: 'Otro', hacia: 'Nuevo' }]]);
assert.deepEqual((await resumen(ana, 'Nuevo/Inicio.md')), ['mover:jefa@x.cl', 'editar:ana@x.cl', 'crear:jefa@x.cl']);
await estados(jefa, [[200, 'POST', '/api/borrar', { ruta: 'Nuevo' }], [200, 'POST', '/api/proyecto', { nombre: 'Nuevo' }], [200, 'POST', '/api/permiso', { correo: 'eva@x.cl', proyecto: 'Nuevo', rol: 'editor' }]]);
assert.deepEqual(await resumen(eva, 'Nuevo/Inicio.md'), ['crear:jefa@x.cl']);
assert.deepEqual((await eva.api('GET', '/api/borradas')).lista.filter(b => b.ruta.startsWith('Nuevo/')), []);
assert.ok((await jefa.api('GET', '/api/borradas')).lista.some(b => b.ruta === 'Nuevo/sub/M.md'));
// Lo que llega de un equipo, lo anterior al historial y los enlaces corregidos.
globalThis.fetch = fetchReal;
await nube.notasEscribir({ ruta: 'H/E.md', texto: 'ver [[H/Inicio]]', equipo: 'mac' });
remota.exec("DELETE FROM notas_historial WHERE ruta = 'H/E.md'");
await editar(eva, 'H/E.md', 'ver [[H/Inicio]] y más');
await estados(eva, [[200, 'POST', '/api/mover', { desde: 'H/Inicio.md', hacia: 'H/Portada.md' }]]);
assert.deepEqual(await resumen(eva, 'H/E.md'), ['enlaces:eva@x.cl', 'editar:eva@x.cl', 'previa:']);
vig = (await eva.api('GET', '/api/nota?ruta=H/E.md')).version;
await nube.notasEscribir({ ruta: 'H/E.md', texto: 'del mac', base: vig, equipo: 'mac' });
await nube.notasEscribir({ ruta: 'H/E.md', texto: 'del mac', base: vig, equipo: 'mac' });
await nube.notasBorrar({ ruta: 'H/E.md', base: (await eva.api('GET', '/api/nota?ruta=H/E.md')).version, equipo: 'mac' });
assert.deepEqual((await resumen(eva, 'H/E.md')).slice(0, 3), ['borrar:equipo:mac', 'editar:equipo:mac', 'enlaces:eva@x.cl'], 'repetir una escritura no la duplica');
// Pasados 90 días queda la última versión de cada día.
await nota('H/D.md', 'a');
const vieja = remota.prepare("INSERT INTO notas_historial (ruta, accion, version, texto, autor, desde, hasta) VALUES ('H/D.md', 'editar', ?, ?, 'x', ?, ?)");
remota.exec("DELETE FROM notas_historial WHERE ruta = 'H/D.md'");
for (const [v, d] of [['1', '2020-01-01T10:00:00.000Z'], ['2', '2020-01-01T12:00:00.000Z'], ['3', '2020-01-02T10:00:00.000Z']]) vieja.run(v, v, d, d);
await editar(eva, 'H/D.md', 'b');
assert.deepEqual(remota.prepare("SELECT texto FROM notas_historial WHERE ruta = 'H/D.md' ORDER BY id").all().map(f => f.texto), ['2', '3', 'a', 'b']);

// --- llaves personales: un equipo conectado con los permisos de su dueña ---
await estados(jefa, [[200, 'POST', '/api/proyecto', { nombre: 'Ll' }], [200, 'POST', '/api/permiso', { correo: 'eva@x.cl', proyecto: 'Ll', rol: 'editor' }]]);
await estados(new Navegador(), [[401, 'GET', '/api/llaves'], [401, 'POST', '/api/llaves', { nombre: 'x' }]]);
assert.equal((await eva.pedir('/api/llaves', { metodo: 'POST', datos: { nombre: 'x' }, cabeceras: {} })).status, 403, 'otra página no puede crear llaves');
await estados(eva, [[400, 'POST', '/api/llaves', { nombre: ' ' }]]);
const { token: llave } = await eva.api('POST', '/api/llaves', { nombre: 'Notebook' });
assert.match(llave, /^bn_[\w-]{43}$/);
assert.ok(!JSON.stringify(remota.prepare('SELECT * FROM tokens').all()).includes(llave), 'en la base solo queda el hash');
const [suya] = (await eva.api('GET', '/api/llaves')).lista;
assert.deepEqual([suya.nombre, suya.usado, Object.keys(suya).sort().join()], ['Notebook', null, 'creado,id,nombre,usado']);
assert.deepEqual((await jefa.api('GET', '/api/llaves')).lista, []);
const conLlave = async (token, op, args, extra = {}) => {
  const r = await web.fetch(new Request(`${ORIGEN}/api`, { method: 'POST', headers: { authorization: `Bearer ${token}`, ...extra }, body: JSON.stringify({ op, args }) }), env);
  return { estado: r.status, ...(await r.json()) };
};
const lista = async () => (await conLlave(llave, 'notasLista')).resultado.map(x => x.ruta);
assert.ok((await lista()).includes('Ll/Inicio.md'));
assert.ok((await lista()).every(x => /^(H|Nuevo|Ll)\//.test(x)), 'solo los proyectos de la dueña');
assert.ok((await eva.api('GET', '/api/llaves')).lista[0].usado > 0);
for (const [estado, op, args] of [
  [403, 'notasLeer', { ruta: 'Secreto/Plan.md' }], [403, 'notasLeer', { ruta: 'Secreto/NoExiste.md' }], [403, 'notasLeer', { ruta: 'web.md' }], [400, 'notasLeer', { ruta: 'Ll/../Secreto/Plan.md' }], [400, 'notasLeer', {}],
  [403, 'notasEscribir', { ruta: 'Secreto/x.md', texto: 'x' }], [403, 'notasEscribir', { ruta: 'Inventado/x.md', texto: 'x' }], [403, 'notasEscribir', { ruta: 'suelta.md', texto: 'x' }],
  [403, 'notasBorrar', { ruta: 'Secreto/Plan.md', base: 'x' }], [400, 'listarProyectos', {}], [400, 'buscar', {}], [400, 'constructor', {}], [400, 'notasRevision2', {}],
]) assert.equal((await conLlave(llave, op, args)).estado, estado, `${op} ${JSON.stringify(args)}`);
for (const malo of ['', 'x', TOKEN, `${llave}x`, `bn_${'A'.repeat(43)}`]) assert.equal((await conLlave(malo, 'notasLista')).estado, 401);
assert.equal((await conLlave('x', 'notasLista', {}, { cookie: `__Host-sesion=${eva.galletas.get('__Host-sesion')}` })).estado, 401, 'la sesión no sirve en esta puerta');
for (const ruta of ['/api/arbol', '/api/personas', '/api/llaves']) assert.equal((await web.fetch(new Request(ORIGEN + ruta, { headers: { authorization: `Bearer ${llave}`, 'x-bitacora-token': 'x' } }), env)).status, 401, 'la llave no abre el resto');
// La autoría la pone el servidor.
await conLlave(llave, 'notasEscribir', { ruta: 'Ll/De Claude.md', texto: 'a', claude: true, equipo: 'x', autor: 'jefa@x.cl' });
await conLlave(llave, 'notasEscribir', { ruta: 'Ll/A mano.md', texto: 'a', equipo: 'x' });
assert.deepEqual([await resumen(eva, 'Ll/De Claude.md'), await resumen(eva, 'Ll/A mano.md')], [['crear:claude:eva@x.cl'], ['crear:eva@x.cl']]);
// Claude, con la llave: ve y cambia solo lo de su dueña, y queda a nombre de los dos.
const bov = async (metodo, args) => conLlave(llave, 'notasBoveda', { metodo, args, claude: true, equipo: 'x', autor: 'jefa@x.cl' });
const arbolEva = (await bov('arbol')).resultado;
assert.ok(arbolEva.notas.length && arbolEva.notas.every(x => /^(H|Nuevo|Ll)\//.test(x.ruta)) && !JSON.stringify(arbolEva).includes('Secreto'));
assert.ok((await bov('buscar', { consulta: 'a' })).resultado.every(x => /^(H|Nuevo|Ll)\//.test(x.ruta)));
assert.equal((await bov('crear', { ruta: 'Ll/Directa.md', texto: 'hola' })).estado, 200);
assert.deepEqual(await resumen(eva, 'Ll/Directa.md'), ['crear:claude:eva@x.cl']);
for (const [estado, metodo, args] of [
  [403, 'leer', 'Secreto/Plan.md'], [403, 'leer', 'Secreto/NoExiste.md'], [403, 'crear', { ruta: 'Secreto/x.md', texto: 'x' }], [403, 'crear', { ruta: 'suelta.md', texto: 'x' }],
  [403, 'guardar', { ruta: 'Secreto/Plan.md', texto: 'x', version: 'x' }], [403, 'crearProyecto', { nombre: 'Mío' }], [403, 'mover', { desde: 'Ll/Directa.md', hacia: 'Secreto/Directa.md' }],
  [403, 'mover', { desde: 'Secreto/Plan.md', hacia: 'Ll/Plan.md' }], [403, 'borrar', { ruta: 'Secreto/Plan.md' }], [400, 'borrar', { ruta: 'Ll' }], [400, 'mover', { desde: 'Ll', hacia: 'Otro2' }],
  [400, 'restaurar', { ruta: 'Ll/Directa.md' }], [400, 'historial', 'Ll/Directa.md'], [400, 'constructor', {}],
]) assert.equal((await bov(metodo, args)).estado, estado, `${metodo} ${JSON.stringify(args)}`);
assert.equal((await bov('borrar', { ruta: 'Ll/Directa.md' })).estado, 200);
// Cada una anula solo las suyas; al quitar el acceso deja de servir, y no revive si se devuelve.
await jefa.api('POST', '/api/anular-llave', { id: suya.id });
let rl = (await conLlave(llave, 'notasRevision')).resultado;
await estados(jefa, [[200, 'POST', '/api/permiso', { correo: 'eva@x.cl', proyecto: 'Ll', rol: null }]]);
assert.notEqual((await conLlave(llave, 'notasRevision')).resultado, rl, 'el equipo se entera del cambio de permisos');
assert.equal((await conLlave(llave, 'notasLeer', { ruta: 'Ll/Inicio.md' })).estado, 403);
await estados(jefa, [[200, 'POST', '/api/quitar-persona', { correo: 'eva@x.cl' }]]);
assert.equal((await conLlave(llave, 'notasLista')).estado, 401);
for (const proyecto of ['Ll', 'H']) await jefa.api('POST', '/api/permiso', { correo: 'eva@x.cl', proyecto, rol: 'editor' });
assert.equal((await conLlave(llave, 'notasLista')).estado, 401);
globalThis.fetch = async () => respuestaGoogle(); pedidoGoogle = null;
await eva.entrar('eva@x.cl');
globalThis.fetch = fetchReal;
const { token: otra } = await eva.api('POST', '/api/llaves', { nombre: 'Dos' });
assert.equal((await conLlave(otra, 'notasLista')).estado, 200);
remota.exec(`UPDATE tokens SET usado = usado - ${91 * 86400_000}`);
assert.equal((await conLlave(otra, 'notasLista')).estado, 401, 'vence a los 90 días sin uso');
const { token: tres } = await eva.api('POST', '/api/llaves', { nombre: 'Tres' });
// El sincronizador, tal cual, con la llave de Eva: baja lo suyo, sube lo que puede y avisa lo que no.
const servidorWeb = createServer(async (req, res) => {
  const partes = []; for await (const x of req) partes.push(x);
  const x = await web.fetch(new Request(ORIGEN + req.url, { method: req.method, headers: req.headers, body: Buffer.concat(partes) }), env);
  res.writeHead(x.status, { 'content-type': 'application/json' }).end(await x.text());
});
await new Promise(ok => servidorWeb.listen(0, '127.0.0.1', ok));
const deEva = abrirBoveda(join(tmp, 'eva'));
const sincEva = crearSincronizador({ db: new DatabaseSync(':memory:'), boveda: deEva, nube: clienteNube({ url: `http://127.0.0.1:${servidorWeb.address().port}`, token: tres }), equipo: 'eva' });
deEva.crear({ ruta: 'Personal/Diario.md', texto: 'privado' }); deEva.crear({ ruta: 'Ll/Nueva.md', texto: 'nueva' });
let re = await sincEva();
assert.equal(re.subidas, 1);
assert.match(re.avisos.join(), /^Personal: 1 cambio no se subió porque no tienes acceso/);
assert.ok(deEva.existe('Ll/De Claude.md') && deEva.existe('H/Portada.md') && !deEva.existe('Secreto/Plan.md'));
await sincEva();
assert.equal(await sincEva(), null, 'lo que no puede subir no la deja revisando sin parar');
// Al perder un proyecto, su copia local queda y nada se borra en línea.
await estados(jefa, [[200, 'POST', '/api/permiso', { correo: 'eva@x.cl', proyecto: 'H', rol: null }]]);
re = await sincEva();
assert.ok(deEva.existe('H/Portada.md') && re.borradas === 0);
await estados(jefa, [[200, 'GET', '/api/nota?ruta=H/Portada.md']]);
servidorWeb.close();

// --- memorias: solo las ve el administrador fijo ---
await nube.guardar({ clave: 'm1', proyecto: '~/Proyectos/RN', tipo: 'hecho', creado: '2026-01-02T00:00:00.000Z', tags: 'tablas', texto: 'La tabla de evaluación relaciona contratos.' });
await nube.guardar({ clave: 'm2', proyecto: 'github.com/yo/app', tipo: 'decision', creado: '2026-01-03T00:00:00.000Z', tags: '', texto: 'Se usa Serilog' });
let lm = await jefa.api('GET', '/api/memorias');
assert.deepEqual([lm.memorias.map(x => x.texto), lm.hayMas, lm.proyectos.map(x => x.n)], [['Se usa Serilog', 'La tabla de evaluación relaciona contratos.'], false, [1, 1]]);
assert.equal((await jefa.api('GET', '/api/arbol')).yo.memorias, true);
const buscarM = async x => (await jefa.api('GET', `/api/memorias?${x}`)).memorias.length;
assert.deepEqual([await buscarM('q=evaluacion'), await buscarM('q=contr%20tabl'), await buscarM('q=contr%20serilog'), await buscarM('q=%22*%20('), await buscarM('tipo=decision'), await buscarM('proyecto=~/Proyectos/RN'), await buscarM('limite=1')], [1, 1, 0, 0, 1, 1, 1]);
// Fijar y archivar.
const [serilog, tabla] = lm.memorias, marcar = (id, estado) => ['POST', '/api/marcar-memoria', { id, estado }];
await estados(jefa, [[200, ...marcar(tabla.id, 'fijada')], [200, ...marcar(serilog.id, 'archivada')], [400, ...marcar(tabla.id, 'x')], [400, ...marcar('x', null)], [404, ...marcar(9999, null)], [400, 'GET', '/api/memorias?estado=x']]);
assert.deepEqual([await buscarM(''), await buscarM('estado=fijada'), await buscarM('estado=archivada'), await buscarM('estado=todas'), await buscarM('q=serilog'), await buscarM('q=serilog&estado=todas'), await buscarM(`q=%23n${serilog.id}&tipo=tarea`)], [1, 1, 1, 2, 0, 1, 1]);
assert.deepEqual((await jefa.api('GET', '/api/memorias')).proyectos.map(x => x.n), [0, 1], 'la cuenta sigue al filtro');
assert.deepEqual((await nube.recientes({})).map(x => [x.id, x.estado]), [[tabla.id, 'fijada']], 'Claude recibe lo mismo');
await estados(jefa, [[200, ...marcar(tabla.id, null)], [200, ...marcar(serilog.id, null)]]);
// Cada repositorio pertenece a un proyecto de notas; la relación sigue al proyecto si se renombra y desaparece si se borra.
await jefa.api('POST', '/api/proyecto', { nombre: 'RN' }); await jefa.api('POST', '/api/proyecto', { nombre: 'Ap' });
const asignar = (proyecto, repos) => ['POST', '/api/repositorios', { proyecto, repos }], deNotas = async p => (await jefa.api('GET', `/api/memorias?notas=${p}`)).memorias.map(x => x.proyecto);
await estados(jefa, [[200, ...asignar('RN', ['~/Proyectos/RN', 'github.com/yo/app', 'github.com/yo/app'])], [200, ...asignar('Ap', ['github.com/yo/app', 'sin/memorias'])],
  [404, ...asignar('Nada', [])], [400, ...asignar('RN', 'x')], [400, ...asignar('RN/x', [])], [400, ...asignar('RN', [1])]]);
assert.deepEqual([await deNotas('RN'), await deNotas('Ap'), await deNotas('Nada')], [['~/Proyectos/RN'], ['github.com/yo/app'], []], 'está en un solo proyecto');
assert.deepEqual((await jefa.api('GET', '/api/memorias')).proyectos, [{ id: 'github.com/yo/app', n: 1, notas: 'Ap' }, { id: 'sin/memorias', n: 0, notas: 'Ap' }, { id: '~/Proyectos/RN', n: 1, notas: 'RN' }]);
await estados(jefa, [[200, 'POST', '/api/mover', { desde: 'RN', hacia: 'RedN' }], [200, 'POST', '/api/borrar', { ruta: 'Ap' }], [200, 'POST', '/api/proyecto', { nombre: 'Ap' }]]);
assert.deepEqual([await deNotas('RedN'), await deNotas('RN'), await deNotas('Ap')], [['~/Proyectos/RN'], [], []]);
// Asociar desde Claude y desde la web es la misma relación. El contexto lleva las memorias de todos los repositorios del proyecto.
await nube.notasAsociar({ repo: 'github.com/yo/app', proyecto: 'RedN' });
assert.equal((await deNotas('RedN')).length, 2);
assert.equal((await nube.notasContexto({ repo: '~/Proyectos/RN' })).memorias, 2);
await nube.guardar({ clave: 'm3', proyecto: 'suelto', tipo: 'nota', creado: '2026-01-04', tags: '', texto: `${'x'.repeat(300)} ver [[RedN/Inicio]]` });
const mg = (await jefa.api('GET', '/api/memorias-grafo')).memorias;
assert.deepEqual(mg.map(x => [x.proyecto, x.notas, x.enlaces, x.texto.length <= 200]), [['suelto', null, ['RedN/Inicio'], true], ['github.com/yo/app', 'RedN', [], true], ['~/Proyectos/RN', 'RedN', [], true]]);
await nube.olvidar({ id: mg[0].id });
const mem = lm.memorias[1], cambio = { id: mem.id, texto: 'La tabla une evaluadores', tipo: 'nota', tags: 'x', previo: mem.texto };
await jefa.api('POST', '/api/permiso', { correo: 'eva@x.cl', proyecto: 'H', rol: 'editor' });
await jefa.api('POST', '/api/general', { correo: 'ana@x.cl', general: true });
globalThis.fetch = async () => respuestaGoogle(); pedidoGoogle = null;
await ana.entrar('ana@x.cl'); await eva.entrar('eva@x.cl');
globalThis.fetch = fetchReal;
for (const n of [ana, eva]) {
  assert.equal((await n.api('GET', '/api/arbol')).yo.memorias, undefined);
  await estados(n, [[403, 'GET', '/api/memorias'], [403, 'GET', '/api/memorias-grafo'], [403, ...marcar(mem.id, 'fijada')], [403, ...asignar('H', [])], [403, 'PUT', '/api/memoria', cambio], [403, 'POST', '/api/borrar-memoria', { id: mem.id }]]);
}
await estados(new Navegador(), [[401, 'GET', '/api/memorias'], [401, 'POST', '/api/borrar-memoria', { id: mem.id }]]);
await estados(jefa, [[400, 'PUT', '/api/memoria', { ...cambio, texto: ' ' }], [400, 'PUT', '/api/memoria', { ...cambio, tipo: 'x' }], [400, 'PUT', '/api/memoria', { ...cambio, id: 'x' }],
  [409, 'PUT', '/api/memoria', { ...cambio, previo: 'otra cosa' }], [200, 'PUT', '/api/memoria', cambio], [409, 'PUT', '/api/memoria', cambio]]);
assert.deepEqual((await nube.buscar({ consulta: 'evaluadores' })).memorias.map(x => [x.id, x.tipo, x.tags]), [[mem.id, 'nota', 'x']], 'Claude recibe la versión corregida');
assert.equal((await nube.buscar({ consulta: 'contratos' })).memorias.length, 0);
await estados(jefa, [[200, 'POST', '/api/borrar-memoria', { id: mem.id }], [404, 'POST', '/api/borrar-memoria', { id: mem.id }], [400, 'POST', '/api/borrar-memoria', {}]]);

// Cerrar sesión la invalida de verdad.
const copia = new Navegador();
copia.galletas = new Map(jefa.galletas);
await estados(jefa, [[200, 'POST', '/api/nota', { ruta: 'web.md', texto: 'hola' }], [200, 'POST', '/api/salir', {}]]);
await estados(copia, [[401, 'GET', '/api/arbol']]);

// Lo creado en línea llega al equipo.
await mac.sinc();
assert.equal(mac.leer('web.md'), 'hola');
// --- CSV: se sincronizan, pero un equipo con una versión anterior no los recibe (los borraría de la nube) ---
const pc = equipo('pc'), otroPc = equipo('otro');
await pc.sinc(); await otroPc.sinc();
pc.poner('Tablas/T.csv', 'a;b\r\n1;#x\r\n'); pc.poner('Tablas/N.md', '[[T.csv]]');
await pc.sinc(); await otroPc.sinc();
assert.equal(otroPc.leer('Tablas/T.csv'), 'a;b\r\n1;#x\r\n');
const enLista = async a => (await nube.notasLista(a)).map(n => n.ruta).filter(r => r.startsWith('Tablas/')).sort();
assert.deepEqual([await enLista(), await enLista({ csv: true })], [['Tablas/N.md'], ['Tablas/N.md', 'Tablas/T.csv']]);
const d1 = bovedaD1(adaptadorD1(DB));
assert.deepEqual((await d1.arbol()).notas.find(n => n.ruta === 'Tablas/T.csv').etiquetas, []);
assert.equal((await d1.mover({ desde: 'Tablas/T.csv', hacia: 'Tablas/U' })).ruta, 'Tablas/U.csv');
assert.equal((await d1.leer('Tablas/N.md')).texto, '[[U.csv]]');
pc.poner('Tablas/U.csv', 'x'); otroPc.poner('Tablas/U.csv', 'y');
await pc.sinc(); await pc.sinc(); await otroPc.sinc();
assert.ok(readdirSync(join(otroPc.dir, 'Tablas')).some(f => /^U \(conflicto otro .*\)\.csv$/.test(f)), 'la copia en conflicto sigue siendo una tabla');

servidor.close();
rmSync(tmp, { recursive: true });
console.log('✔ notas en la nube: todas las pruebas pasaron');
