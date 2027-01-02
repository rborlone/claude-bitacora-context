// Pruebas de la app de notas (enlaces, carpeta y servidor), en una carpeta temporal.
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Indice, partirEtiquetas, conExtension, conSufijo, extraerEnlaces, extraerEtiquetas, nombreArchivo, plano } from './web/enlaces.js';
import { analizar, decodificar, escribirCsv } from './web/csv.js';
import { formatear } from './web/formato.js';
import { dibujar, dibujarDbml } from './web/diagramas.js';
import { paso } from './web/grafo.js';
import { comparar, resumir } from './web/diferencias.js';
import { nombresCortos, resumen, seParece, tituloDe } from './web/memorias.js';
import { abrirBoveda } from './boveda.js';
import { iniciarServidor } from './servidor.js';

const tmp = mkdtempSync(join(tmpdir(), 'notas-'));
const dir = join(tmp, 'boveda');
const b = abrirBoveda(dir);
const leer = r => readFileSync(join(dir, r), 'utf8');
const falla = (estado, f) => assert.throws(f, e => e.estado === estado);

// --- enlaces y etiquetas ---
const destinos = t => extraerEnlaces(t).map(e => e.destino);
assert.deepEqual(destinos('[[A]] ![[b.png]] [[C#Sec|alias]] [[#aqui]] | [[D\\|x]] |'), ['A', 'b.png', 'C', 'D']);
assert.deepEqual(destinos('[x](otra%20nota.md#s) [y](https://x.cl) [z](<con espacio.md>) [c](a(1).md) [m](mailto:a@b.cl) [h](#x)'),
  ['otra nota.md', 'con espacio.md', 'a(1).md']);
assert.deepEqual(destinos('`[[no]]` ``a ` [[no]]``\n```js\n[[no]]\n```\n~~~\n[[no]]\n```\n~~~\n[[si]]'), ['si'], 'ignora el código');
assert.deepEqual(extraerEtiquetas('---\ntags: [uno, "dos"]\n---\n# Título\n#tres/sub y #123 a#no `#no` #Año #tres/sub'), ['uno', 'dos', 'tres/sub', 'Año']);
assert.deepEqual(extraerEtiquetas('---\ntitulo: x\ntags:\n  - uno\n  - dos\notro: y\n---\n'), ['uno', 'dos']);
assert.equal(plano('Recuperación ÑANDÚ'), 'recuperacion nandu');
assert.deepEqual(partirEtiquetas('#uno y #dos/b, #123 a#no'), [{ etiqueta: 'uno' }, { texto: ' y ' }, { etiqueta: 'dos/b' }, { texto: ', #123 a#no' }]);
assert.deepEqual(partirEtiquetas('nada'), [{ texto: 'nada' }]);

// --- CSV ---
const celdas = (t, s) => analizar(t, s).filas.map(f => f.celdas);
assert.deepEqual(celdas('a,b\n"x, ""y""\nz",\n\n1,2'), [['a', 'b'], ['x, "y"\nz', ''], [''], ['1', '2']]);
assert.deepEqual(celdas('a;b\r\n1,5;2\r\n'), [['a', 'b'], ['1,5', '2']], 'reconoce el punto y coma aunque haya comas');
assert.deepEqual([celdas('a\tb\n1\t2'), celdas('sep=|\na|b'), celdas('solo'), celdas('')], [[['a', 'b'], ['1', '2']], [['a', 'b']], [['solo']], []]);
assert.deepEqual([analizar('a,"b').roto, analizar('a,b"c"').roto, celdas('a,b"c"')], [true, false, [['a', 'b"c"']]]);
for (const t of ['', 'a', 'a,b\n', 'a,b\r\n"1",2\r\n', '\uFEFFsep=;\r\na;b\r\n"x";  y ', 'a,b\n\n\n', '"a,\n"', 'a,"b', ',\n,']) assert.equal(escribirCsv(analizar(t)), t, `sin editar queda idéntico: ${JSON.stringify(t)}`);
const editada = analizar('a;b\r\n"1";2\r\n"3";4\r\n');
editada.filas[1] = { celdas: ['x;y', 'dice "no" x'] };
assert.equal(escribirCsv(editada), 'a;b\r\n"x;y";"dice ""no"" x"\r\n"3";4\r\n', 'las demás filas no cambian');
assert.equal(decodificar(Buffer.from('Año;Ñuñoa', 'latin1')), 'Año;Ñuñoa');
assert.equal(decodificar(Buffer.from('\uFEFFAño\rx')), 'Año\nx');
assert.equal(decodificar(Buffer.from('\uFEFFAño\tx', 'utf16le')), 'Año\tx');
assert.deepEqual([conExtension('a.csv', 'b'), conExtension('a.csv', 'b.CSV'), conExtension('a.md', 'b.csv'), conSufijo('P/a.csv', '(copia)'), nombreArchivo('Ventas: 2026.CSV'), nombreArchivo('?.md')],
  ['b.csv', 'b.CSV', 'b.csv.md', 'P/a (copia).csv', 'Ventas- 2026.csv', '-.md']);

// --- barra de formato: «…» marca la selección ---
const dar = (accion, t) => {
  const a = t.indexOf('«'), b = t.indexOf('»') < 0 ? a : t.indexOf('»') - 1, limpio = t.replace(/[«»]/g, '');
  const r = formatear(accion, limpio, a, b), s = limpio.slice(0, r.desde) + r.texto + limpio.slice(r.hasta);
  return `${s.slice(0, r.sel[0])}«${s.slice(...r.sel)}»${s.slice(r.sel[1])}`;
};
for (const [accion, antes, despues] of [
  ['negrita', 'a «hola »b', 'a **«hola»** b'], ['negrita', 'a **«hola»** b', 'a «hola» b'], ['negrita', '«**hola**»', '«hola»'], ['negrita', 'ho«»la', '**«hola»**'], ['negrita', '«»', '**«»**'],
  ['cursiva', '**«x»**', '***«x»***'], ['cursiva', '***«x»***', '**«x»**'], ['negrita', '***«x»***', '*«x»*'], ['cursiva', '*«x»*', '«x»'], ['tachado', '«x»', '~~«x»~~'],
  ['codigo', '«x»', '`«x»`'], ['codigo', '«a\nb»', '«```\na\nb\n```»'], ['codigo', '«```\na\n```»', '«a»'],
  ['lista', 'a«»\nb', '- a«»\nb'], ['lista', '«a\n\n  b\n»c', '«- a\n\n  - b»\nc'], ['lista', '«- a\n- b»', '«a\nb»'], ['numerada', '«- a\n- b»', '«1. a\n2. b»'],
  ['tareas', '«1. a»', '«- [ ] a»'], ['lista', '«- [x] a»', '«- a»'], ['cita', '«a\n\nb»', '«> a\n> \n> b»'], ['lista', '«»', '- «»'],
  ['titulo2', '# a«»', '## a«»'], ['titulo0', '### a«»', 'a«»'],
  ['nota', '«Plan»', '[[«Plan»]]'], ['enlace', '«Sitio»', '[Sitio](«https://»)'], ['enlace', '«https://x.cl»', '[«texto»](https://x.cl)'], ['enlace', '«»', '[«texto»](https://)'],
  ['separador', 'a«»\nb', 'a\nb\n\n---\n«»\n'], ['separador', 'a\n\n«»\n\nb', 'a\n\n---\n«»\n\nb'],
]) assert.equal(dar(accion, antes), despues, `${accion}: ${antes}`);
const enBloque = dar('tabla', '| a |\n|---|\n| «»1 |\n| 2 |\n\nfin');
assert.ok(enBloque.startsWith('| a |\n|---|\n| 1 |\n| 2 |\n\n| «Columna 1» |') && enBloque.endsWith('|\n\nfin'), 'no parte una tabla');
assert.ok(dar('diagrama', '```js\n«»\n\nx\n```\nfin').startsWith('```js\n\n\nx\n```\n\n```mermaid\n'), 'ni un bloque de código');
assert.throws(() => formatear('otro', '', 0), /desconocido/);

const ind = new Indice(['Nota.md', 'a/Nota.md', 'a/b/Otra.md', 'a/img.png', 'v1.2.md']);
assert.equal(ind.resolverWiki('nota', 'a/x.md'), 'a/Nota.md', 'prefiere la misma carpeta');
assert.equal(ind.resolverWiki('nota', 'a/b/Otra.md'), 'a/Nota.md', 'después el mismo proyecto');
assert.equal(ind.resolverWiki('nota', 'z/x.md'), 'Nota.md', 'después la ruta más corta');
assert.equal(ind.resolverWiki('/nota', 'a/x.md'), 'Nota.md', 'con / parte de la raíz');
assert.equal(ind.resolverWiki('/otra', 'a/b/Otra.md'), null);
assert.equal(ind.textoWiki('a/Nota.md', 'a/b/Otra.md'), 'Nota');
assert.equal(ind.textoWiki('a/Nota.md', 'z/x.md'), 'a/Nota');
assert.equal(ind.textoWiki('Nota.md', 'a/x.md'), '/Nota');
assert.equal(ind.resolverWiki('b/otra', 'Nota.md'), 'a/b/Otra.md');
assert.equal(ind.resolverWiki('v1.2', 'Nota.md'), 'v1.2.md');
assert.equal(ind.resolverWiki('img.png', 'Nota.md'), 'a/img.png');
assert.equal(ind.resolverWiki('../../fuera', 'Nota.md'), null);
assert.equal(ind.resolverMd('../Nota.md', 'a/b/Otra.md'), 'a/Nota.md');

// --- crear, guardar y conflictos ---
const { version } = b.crear({ ruta: 'Inicio', texto: 'Ver [[Plan]] y [el plan](proy/Plan.md#uno).\n`[[Plan]]`' });
b.crear({ ruta: 'proy/Plan.md', texto: '# Plan\nVuelve a [[Inicio|inicio]], [rel](../Inicio.md) y ![[foto.png]] #trabajo' });
falla(409, () => b.crear({ ruta: 'Inicio.md' }));
const v2 = b.guardar({ ruta: 'Inicio.md', texto: leer('Inicio.md') + '\nfin', version }).version;
falla(409, () => b.guardar({ ruta: 'Inicio.md', texto: 'pisar', version }));
assert.equal(b.leer('Inicio.md').version, v2);
assert.match(leer('Inicio.md'), /fin$/);
writeFileSync(join(dir, 'crlf.md'), 'a\r\nb\r\n');
b.guardar({ ruta: 'crlf.md', texto: 'a\nb\nc\n', version: b.leer('crlf.md').version });
assert.equal(leer('crlf.md'), 'a\r\nb\r\nc\r\n', 'conserva los saltos de línea');
writeFileSync(join(dir, 'latin.md'), Buffer.from([0x61, 0xf1, 0x6f]));
falla(415, () => b.leer('latin.md'));

// --- backlinks y renombrar ---
writeFileSync(join(dir, 'proy', 'foto.png'), 'png');
assert.deepEqual(b.leer('proy/Plan.md').entrantes.map(e => e.ruta), ['Inicio.md']);
let r = b.mover({ desde: 'proy/Plan.md', hacia: 'archivo/Plan 2027 (v1)' });
assert.equal(r.ruta, 'archivo/Plan 2027 (v1).md');
assert.equal(leer('Inicio.md'), 'Ver [[Plan 2027 (v1)]] y [el plan](archivo/Plan%202027%20%28v1%29.md#uno).\n`[[Plan]]`\nfin');
assert.match(leer('archivo/Plan 2027 (v1).md'), /\[\[Inicio\|inicio\]\], \[rel\]\(\.\.\/Inicio\.md\) y !\[\[foto\.png\]\]/);
assert.deepEqual(b.leer('archivo/Plan 2027 (v1).md').entrantes.map(e => e.ruta), ['Inicio.md']);
b.mover({ desde: 'archivo', hacia: 'hist/archivo' });
assert.match(leer('hist/archivo/Plan 2027 (v1).md'), /\[rel\]\(\.\.\/\.\.\/Inicio\.md\)/, 'al mover una carpeta ajusta los relativos');
assert.match(leer('Inicio.md'), /\(hist\/archivo\/Plan%202027/);

// Una nota nueva con el mismo nombre no debe robarse los enlaces.
b.crear({ ruta: 'x/Uno.md', texto: '' }); b.crear({ ruta: 'y/Dos.md', texto: '' });
b.crear({ ruta: 'Ref.md', texto: '[[Uno]] [[Dos]]' });
b.mover({ desde: 'y/Dos.md', hacia: 'Uno.md' });
assert.equal(leer('Ref.md'), '[[x/Uno]] [[Uno]]');
falla(409, () => b.mover({ desde: 'Ref.md', hacia: 'Uno.md' }));
falla(400, () => b.mover({ desde: 'hist', hacia: 'hist/dentro' }));
b.mover({ desde: 'Ref.md', hacia: 'REF.md' });
assert.ok(readdirSync(dir).includes('REF.md'), 'cambia solo mayúsculas');

// --- proyectos ---
assert.equal(b.crearProyecto({ nombre: 'P1' }).ruta, 'P1/Inicio.md');
b.crearProyecto({ nombre: 'P2' });
falla(409, () => b.crearProyecto({ nombre: 'P1' }));
for (const nombre of ['a/b', '', '.x', '..', undefined]) falla(400, () => b.crearProyecto({ nombre }));
b.crear({ ruta: 'P1/docs/Uso.md', texto: '[[Inicio]] [[P2/Inicio]] unicornio' });
b.crear({ ruta: 'P2/Uso.md', texto: '[[docs/Uso]] unicornio' });
assert.deepEqual(b.leer('P1/Inicio.md').entrantes.map(e => e.ruta), ['P1/docs/Uso.md'], '[[Inicio]] es el del mismo proyecto');
assert.deepEqual(b.buscar({ consulta: 'unicornio', proyecto: 'P1' }).map(x => x.ruta), ['P1/docs/Uso.md']);
assert.equal(b.buscar({ consulta: 'unicornio' }).length, 2);
b.mover({ desde: 'P2', hacia: 'Proyecto 2' });
assert.equal(leer('P1/docs/Uso.md'), '[[Inicio]] [[Proyecto 2/Inicio]] unicornio', 'renombrar un proyecto corrige los enlaces');
b.mover({ desde: 'P1/docs/Uso.md', hacia: 'Proyecto 2/docs/Uso.md' });
assert.equal(leer('Proyecto 2/docs/Uso.md'), '[[P1/Inicio]] [[Proyecto 2/Inicio]] unicornio', 'al cambiar de proyecto solo se corrige lo que se rompería');

// --- grafo ---
b.crear({ ruta: 'G/A.md', texto: '[[B]] [[B|otra vez]] [[A]] [[Falta]] [[falta]] ![[no-esta.png]] [x](nada.md) `[[C]]`' });
b.crear({ ruta: 'G/B.md', texto: '[a](A.md) [[C]] ![[foto.png]]' });
b.crear({ ruta: 'G/C.md', texto: '' });
const deG = lista => lista.filter(e => e.desde.startsWith('G/'));
assert.deepEqual(deG(b.grafo().enlaces), [{ desde: 'G/A.md', hacia: 'G/B.md' }, { desde: 'G/B.md', hacia: 'G/C.md' }], 'cada par una vez, sin imágenes ni código');
assert.deepEqual(deG(b.grafo().faltan), [{ desde: 'G/A.md', destino: 'Falta' }]);
b.borrar({ ruta: 'G' });
{
  const nodo = grado => ({ x: 0, y: 0, vx: 0, vy: 0, grado }); // todos parten en el mismo punto
  const [x, y, z] = [nodo(1), nodo(1), nodo(0)];
  for (let f = 1; f > 0.005; f *= 0.98) paso([x, y, z], [{ a: x, b: y }], f);
  const d = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  assert.ok([x, y, z].every(n => Number.isFinite(n.x) && Number.isFinite(n.y)));
  assert.ok(d(x, y) > 20 && d(x, y) < d(x, z) && d(x, y) < d(y, z), 'los enlazados quedan más cerca');
}

// --- diagramas ---
const er = dibujarDbml(`Enum estado { nuevo
  "en curso" [note: 'ya "empezó"'] }
Table usuarios as U { id bigint [pk, increment]
  correo varchar(255) [unique, not null] }
Table ventas.pedidos { id int
  usuario_id bigint [ref: > U.id]
  total decimal(10,2) [default: 0]
  "nota larga" "double precision"
  indexes { (id, usuario_id) [pk] } }
Table etiquetas { id int [pk] }
Ref: ventas.pedidos.id <> etiquetas.id`);
for (const parte of ['>ventas.pedidos<', '>decimal(10,2)<', '>nota larga<', '>double precision<', '>U NN<', '>en curso<', '>enum<']) assert.ok(er.includes(parte), parte);
assert.throws(() => dibujarDbml('Table a {\n  id int [ref: > b.id]\n}'), /^Error: Línea 2: .*'b'/);
assert.throws(() => dibujarDbml(''), /no tiene tablas/);
assert.ok(!/<b>|NaN|Infinity|undefined/.test(dibujarDbml('Table "<b>&" [headerColor: #fff] { "x<b>" int [pk]\n padre int [ref: > "<b>&"."x<b>"] }')), 'escapa los nombres y dibuja una tabla que se apunta a sí misma');
{ // modelos al azar, con ciclos: ninguna tabla encima de otra
  let semilla = 5; const azar = n => (semilla = semilla * 16807 % 2147483647) % n;
  for (let k = 0; k < 60; k++) {
    const n = 1 + azar(14);
    const svg = dibujarDbml(Array.from({ length: n }, (_, i) => `Table t${i} {\n id int [pk]\n${Array.from({ length: azar(4) }, (_, j) => ` c${j} int [ref: ${['>', '-', '<>'][azar(3)]} t${azar(n)}.id]\n`).join('')}}`).join('\n'));
    assert.ok(!/NaN|Infinity|undefined/.test(svg));
    const cajas = [...svg.matchAll(/<rect x="([-\d.]+)" y="([-\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="6" fill="#/g)].map(m => m.slice(1).map(Number));
    assert.equal(cajas.length, n);
    cajas.forEach(([x, y, w, h], i) => cajas.slice(i + 1).forEach(([a, b, c, d]) => assert.ok(x >= a + c || a >= x + w || y >= b + d || b >= y + h, `se enciman en el modelo ${k}`)));
  }
}
assert.match(await dibujar('dbml', 'Table usuarios { id int [pk]\n total decimal(10,2) }'), /^<svg[^]*usuarios/);
await assert.rejects(dibujar('mermaid', 'esto no es un diagrama'));
assert.match(await dibujar('mermaid', 'graph TD; A-->B'), /^<svg/, 'un error no traba los siguientes');
const hostil = await dibujar('mermaid', '%%{init: {"securityLevel": "loose", "htmlLabels": true}}%%\ngraph TD; A["<img src=x onerror=alert(1)>"]-->B; click B "javascript:alert(1)"');
assert.ok(!/<script|<img|<foreignObject|href="javascript/i.test(hostil), 'la nota no puede relajar la seguridad');

// --- rutas que no se deben poder tocar ---
writeFileSync(join(tmp, 'secreto.md'), 'x');
mkdirSync(join(tmp, 'afuera'));
symlinkSync(join(tmp, 'afuera'), join(dir, 'salida'));
for (const ruta of ['../secreto.md', '/etc/x.md', 'a/../../secreto.md', '.papelera/x.md', '.git/x.md', 'a\\b.md', 'a\0.md', 'salida/x.md', '', undefined]) {
  falla(400, () => b.leer(ruta));
  if (ruta) falla(400, () => b.crear({ ruta }));
}
falla(400, () => b.crear({ ruta: 'a[b].md' }));
falla(400, () => b.crear({}));

// --- buscar y borrar ---
assert.equal(b.buscar({ consulta: 'plan' })[0].ruta, 'hist/archivo/Plan 2027 (v1).md', 'el título pesa más');
assert.deepEqual(b.buscar({ consulta: '#trabajo' }).map(x => x.ruta), ['hist/archivo/Plan 2027 (v1).md']);
assert.deepEqual(b.buscar({ consulta: 'plan inexistente' }), []);
const { papelera } = b.borrar({ ruta: 'REF.md' });
assert.ok(existsSync(join(dir, papelera)) && !existsSync(join(dir, 'REF.md')));
assert.ok(!b.arbol().notas.some(n => n.ruta.includes('REF')));
const rev = b.revision();
writeFileSync(join(dir, 'externa.md'), 'hecha por otro programa');
assert.notEqual(b.revision(), rev);

// --- servidor ---
let cambios = 0;
const s = await iniciarServidor({ boveda: b, alCambiar: () => { cambios++; } });
const pedir = (metodo, ruta, { datos, cabeceras = { 'x-bitacora-token': s.token } } = {}) => new Promise((ok, mal) => {
  const q = request(s.origen + ruta, { method: metodo, headers: cabeceras }, res => {
    let t = ''; res.on('data', d => { t += d; }).on('end', () => ok({ estado: res.statusCode, texto: t, cabeceras: res.headers }));
  });
  q.on('error', mal).end(datos && JSON.stringify(datos));
});
assert.equal(s.servidor.address().address, '127.0.0.1');
for (const p of ['/', '/app.js', '/vendor.js', '/enlaces.js', '/diferencias.js', '/grafo.js', '/diagramas.js', '/tema.js', '/estilo.css']) assert.equal((await pedir('GET', p, { cabeceras: {} })).estado, 200, p);
assert.match((await pedir('GET', '/')).cabeceras['content-security-policy'], /script-src 'self';/);
assert.ok(!(await pedir('GET', '/', { cabeceras: {} })).texto.includes(s.token));
assert.equal((await pedir('GET', '/api/arbol', { cabeceras: {} })).estado, 401);
assert.equal((await pedir('GET', '/api/arbol', { cabeceras: { 'x-bitacora-token': 'x'.repeat(64) } })).estado, 401);
assert.equal((await pedir('GET', '/api/arbol', { cabeceras: { 'x-bitacora-token': s.token, host: 'malo.cl' } })).estado, 403);
assert.ok(JSON.parse((await pedir('GET', '/api/arbol')).texto).notas.length);
assert.equal((await pedir('GET', '/boveda.js')).estado, 404);
assert.equal((await pedir('POST', '/api/nota', { datos: { ruta: 'web.md', texto: 'hola' } })).estado, 200);
assert.equal(cambios, 1);
assert.equal((await pedir('PUT', '/api/nota', { datos: { ruta: 'web.md', texto: 'x', version: 'vieja' } })).estado, 409);
assert.equal((await pedir('POST', '/api/nota')).estado, 400);
assert.equal((await pedir('GET', '/api/imagen?ruta=proy/foto.png')).cabeceras['content-type'], 'image/png');
assert.equal((await pedir('GET', '/api/imagen?ruta=web.md')).estado, 415);

// Comparar versiones: lo que queda y lo quitado reconstruye el texto anterior; lo que queda y lo agregado, el nuevo.
const dif = (a, b) => comparar(a, b).map(d => d.tipo + d.texto).join('|');
assert.equal(dif('a\nb\nc', 'a\nx\nc\nd'), '=a|-b|+x|=c|+d');
assert.equal(dif('', 'a'), '+a');
assert.equal(dif('a\r\nb', 'a\nb'), '=a|=b');
for (let i = 0; i < 300; i++) {
  const azar = () => Array.from({ length: 1 + Math.floor(Math.random() * 9) }, () => 'abc'[Math.floor(Math.random() * 3)]).join('\n');
  const [x, y] = [azar(), azar()], d = comparar(x, y);
  assert.equal(d.filter(l => l.tipo !== '+').map(l => l.texto).join('\n'), x);
  assert.equal(d.filter(l => l.tipo !== '-').map(l => l.texto).join('\n'), y);
}
const largo = Array.from({ length: 20 }, (_, i) => `l${i}`);
assert.deepEqual(resumir(comparar(largo.join('\n'), [...largo.slice(0, 10), 'z', ...largo.slice(10)].join('\n'))).map(d => d.lineas ?? d.texto), [7, 'l7', 'l8', 'l9', 'z', 'l10', 'l11', 'l12', 7]);

s.servidor.close();
// --- CSV en la carpeta: un archivo más, sin enlaces ni etiquetas propias ---
const conCsv = abrirBoveda(join(tmp, 'csv'));
conCsv.crear({ ruta: 'P/T.csv', texto: 'a,b\n#uno,[[Nota]]\n' });
conCsv.crear({ ruta: 'P/Nota', texto: 'Ver [[T.csv]]' });
assert.deepEqual(conCsv.arbol().notas.map(n => [n.ruta, n.etiquetas.length]).sort(), [['P/Nota.md', 0], ['P/T.csv', 0]]);
assert.deepEqual([conCsv.leer('P/Nota.md').entrantes, conCsv.leer('P/T.csv').entrantes.map(e => e.ruta)], [[], ['P/Nota.md']]);
assert.deepEqual(conCsv.buscar({ consulta: 'uno' }).map(x => x.ruta), ['P/T.csv']);
assert.equal(conCsv.mover({ desde: 'P/T.csv', hacia: 'P/Datos' }).ruta, 'P/Datos.csv');
assert.equal(conCsv.leer('P/Nota.md').texto, 'Ver [[Datos.csv]]');

rmSync(tmp, { recursive: true });
// --- memorias: nombres de repositorios y títulos ---
assert.deepEqual([...nombresCortos(['~/P/RN', 'github.com/yo/app', 'dev.azure.com/otro/app', '', '~']).values()], ['RN', 'yo/app', 'otro/app', 'Sin repositorio', '~']);
assert.equal(resumen('# Usa la v0.7.0 en main. Lo demás no importa.', 200), 'Usa la v0.7.0 en main.');
assert.equal(resumen('una frase larga sin punto', 12), 'una frase…');
assert.equal(tituloDe('dbo.Tabla: ¿relaciona [A/B] #x? Sí.'), 'dbo.Tabla ¿relaciona A B x Sí');
assert.equal(tituloDe('***'), 'Memoria');
assert.equal(tituloDe('2026-12-29: en RNPROD se restauró la tabla. Más.'), 'En RNPROD se restauró la tabla');
assert.ok(seParece('ssh.dev.azure.com/v3/x/Nuevo Red Negocios/Front', 'RedNegocios') && !seParece('github.com/yo/app', 'RedNegocios') && !seParece('github.com/yo/app', 'app'));

console.log('✔ notas: todas las pruebas pasaron');
