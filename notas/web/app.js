// Interfaz de la app de notas.
import { crearEditor, MarkdownIt } from './vendor.js';
import { decodificar } from './csv.js';
import { comparar, resumir } from './diferencias.js';
import { formatear } from './formato.js';
import { crearGrafo } from './grafo.js';
import { crearMemorias, nombresCortos, resumen, tituloDe } from './memorias.js';
import { crearTabla } from './tabla.js';
import {
  Indice, carpetaDe, conExtension, conSufijo, enlacesDe, enmascararCodigo, esCsv, esNota, nombreArchivo, nombreDe, plano, proyectoDe, separarFrontmatter, sinMd, unir, partirEtiquetas } from './enlaces.js';

const $ = id => document.getElementById(id);
const memoria = { // preferencias de la vista; si el navegador no deja guardar, no pasa nada
  leer: (k, d) => { try { return JSON.parse(localStorage.getItem(`notas.${k}`)) ?? d; } catch { return d; } },
  guardar: (k, v) => { try { localStorage.setItem(`notas.${k}`, JSON.stringify(v)); } catch {} },
};

// Crea un elemento; el texto siempre entra como texto, nunca como HTML.
function el(etiqueta, props = {}, ...hijos) {
  const e = Object.assign(document.createElement(etiqueta), props);
  e.append(...hijos.filter(h => h != null));
  return e;
}

// --- API ---
const enHash = /^#token=([0-9a-f]+)$/.exec(location.hash);
if (enHash) {
  sessionStorage.setItem('token', enHash[1]);
  history.replaceState(null, '', location.pathname);
}
const token = sessionStorage.getItem('token') || 'en-linea'; // en línea, la sesión va en una cookie

async function pedir(metodo, ruta, datos) {
  let r;
  try {
    r = await fetch(ruta, { method: metodo, headers: { 'x-bitacora-token': token }, body: datos && JSON.stringify(datos) });
  } catch { throw new Error(arbol.enLinea ? 'No hay conexión a internet.' : 'No hay conexión con la app. ¿Se cerró "npm run notas"?'); }
  if (r.ok) return r;
  const { error = r.statusText } = await r.json().catch(() => ({}));
  throw Object.assign(new Error(r.status !== 401 ? error : arbol.enLinea ? 'Tu sesión terminó o ya no tienes acceso.' : 'Esta pestaña ya no tiene acceso: abre la dirección que muestra "npm run notas".'), { estado: r.status });
}
const api = async (...a) => (await pedir(...a)).json();
const q = encodeURIComponent;

// --- estado ---
let arbol = { notas: [], carpetas: [], adjuntos: [], rev: '' };
let indice = new Indice([]);
let proyecto = memoria.leer('proyecto', ''); // '' = todos
let enTodos = false; // buscar en todos aunque haya un proyecto elegido
let nota = null; // { ruta, version, entrantes }
let sucia = false, conflicto = false;
let temporizador, guardando = Promise.resolve(true), turno = 0;

function avisar(texto, ...acciones) {
  const a = $('aviso');
  a.hidden = !texto;
  a.replaceChildren(...(texto ? [el('span', {}, texto), ...acciones.map(([t, f]) => el('button', { onclick: f }, t)),
    el('button', { onclick: () => avisar('') }, 'Cerrar')] : []));
}
// Si terminó la sesión, se entra en otra pestaña para no perder lo que no se haya guardado en esta.
const avisarError = (e, ...acciones) => avisar(e.message, ...(e.estado === 401 && arbol.enLinea ? [['Entrar de nuevo', () => window.open('/entrar', '_blank', 'noopener')]] : []), ...acciones);
const intentar = f => async (...a) => { try { return await f(...a); } catch (e) { avisarError(e); } };
const estado = t => { $('estado').textContent = t; };

// --- guardar ---
function marcarCambio() {
  sucia = true;
  estado('Sin guardar');
  clearTimeout(temporizador);
  temporizador = setTimeout(guardar, 800);
}
// Un .csv se ve y se edita como tabla; lo demás, en el editor de markdown.
const enTabla = () => !!nota && esCsv(nota.ruta);
const tabla = crearTabla({ $, el, alCambiar: marcarCambio, avisar: t => avisar(t) });
const textoActual = () => (enTabla() ? tabla.texto() : editor.texto());
const editor = crearEditor($('editor'), {
  alCambiar() { marcarCambio(); programarVista(); },
  alSeguir: crudo => { const [d, a] = crudo.split('|')[0].replace(/\\$/, '').split('#'); seguir(d.trim(), a); },
  sugerencias: () => [...arbol.notas.map(n => n.ruta), ...arbol.adjuntos].map(r => ({
    label: esNota(r) ? sinMd(nombreDe(r)) : nombreDe(r), detail: carpetaDe(r).replaceAll('/', ' / '), apply: indice.textoWiki(r, nota?.ruta ?? ''),
  })),
});

// --- barra de formato ---
function dar(accion) {
  if (!nota || enTabla() || document.body.dataset.modo === 'leer') return;
  if (accion === 'buscar') return editor.buscar();
  const { desde, hasta } = editor.seleccion();
  editor.cambiar(formatear(accion, editor.texto(), desde, hasta));
  if (accion === 'nota' && desde === hasta) editor.completar(); // ofrece las notas que hay
}
$('formato').addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); }); // no quita el foco ni la selección
$('formato').addEventListener('click', e => { const b = e.target.closest('[data-formato]'); if (b) dar(b.dataset.formato); });
$('formato-titulo').addEventListener('change', e => { const v = e.target.value; e.target.value = ''; if (v) dar(v); });

// Los guardados van en fila. Devuelve true si no quedó nada por guardar.
function guardar() {
  clearTimeout(temporizador);
  guardando = guardando.then(async () => {
    if (!nota || !sucia) return true;
    if (conflicto) return false;
    const actual = nota;
    sucia = false;
    estado('Guardando…');
    try {
      actual.version = (await api('PUT', '/api/nota', { ruta: actual.ruta, texto: textoActual(), version: actual.version })).version;
      if (!sucia) estado('Guardado');
      return !sucia;
    } catch (e) {
      sucia = true;
      estado('Sin guardar');
      if (e.estado === 409 || e.estado === 404) {
        conflicto = true;
        avisar(e.estado === 404 ? 'La nota ya no existe en el disco.' : 'La nota cambió en el disco mientras la editabas.',
          ['Guardar la mía como copia', intentar(guardarCopia)],
          ...(e.estado === 409 ? [['Usar la del disco', intentar(() => descartarYAbrir(actual.ruta))]] : []));
      } else {
        avisarError(Object.assign(e, { message: `No se pudo guardar: ${e.message}` }), ['Reintentar', async () => { if (await guardar()) avisar(''); }]);
      }
      return false;
    }
  });
  return guardando;
}
async function guardarTodo() { for (let i = 0; i < 5; i++) if (await guardar()) return true; return false; }

async function guardarCopia() {
  const hora = new Date().toLocaleString('sv').replace(/[ :]/g, '-');
  const r = await api('POST', '/api/nota', { ruta: conSufijo(nota.ruta, `(copia ${hora})`), texto: textoActual() });
  await descartarYAbrir(r.ruta);
}
async function descartarYAbrir(ruta) {
  sucia = conflicto = false;
  clearTimeout(temporizador);
  avisar('');
  await cargarArbol();
  await mostrar(ruta);
}
addEventListener('beforeunload', e => { if (sucia) { guardar(); e.preventDefault(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden) guardar(); else sincronizar(); });

// --- abrir ---
const hashDe = (ruta, ancla) => `#/${q(ruta)}${ancla ? `#${q(ancla)}` : ''}`;
function rutaDeHash() {
  const m = /^#\/([^#]+)(?:#(.*))?$/.exec(location.hash);
  try { return m && { ruta: decodeURIComponent(m[1]), ancla: m[2] && decodeURIComponent(m[2]) }; } catch { return null; }
}
function abrir(ruta, ancla) {
  const h = hashDe(ruta, ancla);
  if (location.hash === h) return irAlHash();
  location.hash = h;
}
const irAlHash = intentar(async () => {
  const d = rutaDeHash();
  if (d) { ocultarGrafo(); ocultarMemorias(); }
  if (!d) { if (nota) history.replaceState(null, '', hashDe(nota.ruta)); return; }
  if (nota?.ruta !== d.ruta) {
    if (!await guardarTodo()) { history.replaceState(null, '', hashDe(nota.ruta)); return; }
    await mostrar(d.ruta);
  }
  if (d.ancla) irAAncla(d.ancla);
});
addEventListener('hashchange', irAlHash);

async function mostrar(ruta, { conservarVista = false } = {}) {
  const mio = ++turno;
  let r;
  try { r = await api('GET', `/api/nota?ruta=${q(ruta)}`); }
  catch (e) {
    if (mio === turno && (e.estado === 404 || e.estado === 403)) cerrar();
    throw e;
  }
  if (mio !== turno || (conservarVista && sucia)) return;
  if (nota?.ruta !== r.ruta) soltarImagenes();
  nota = { ruta: r.ruta, version: r.version, entrantes: r.entrantes };
  conflicto = sucia = false;
  document.body.classList.remove('sin-nota');
  if (proyecto && proyectoDe(r.ruta) !== proyecto) ponerProyecto(proyectoDe(r.ruta)); // se llegó por un enlace
  const y = [editor.desplazable.scrollTop, $('vista').scrollTop];
  const csv = esCsv(r.ruta);
  document.body.classList.toggle('es-csv', csv);
  editor.cargar(csv ? '' : r.texto);
  if (csv) tabla.cargar(r.texto, { archivo: nombreDe(r.ruta), conservar: conservarVista });
  estado('');
  pintarCabecera();
  pintarVista();
  pintarArbol();
  if (location.hash !== hashDe(ruta) && rutaDeHash()?.ruta !== ruta) history.replaceState(null, '', hashDe(ruta));
  requestAnimationFrame(() => { editor.desplazable.scrollTop = conservarVista ? y[0] : 0; $('vista').scrollTop = conservarVista ? y[1] : 0; });
  memoria.guardar('ultima', ruta);
}
function cerrar() {
  nota = null; sucia = conflicto = false;
  document.body.classList.add('sin-nota');
  document.body.classList.remove('es-csv');
  history.replaceState(null, '', location.pathname);
  pintarCabecera(); pintarArbol(); pintarPanel([]);
  estado('');
}
function pintarCabecera() {
  $('titulo').value = nota ? sinMd(nombreDe(nota.ruta)) : '';
  $('ubicacion').textContent = nota ? carpetaDe(nota.ruta).replaceAll('/', ' / ') : '';
  document.title = nota ? `${sinMd(nombreDe(nota.ruta))} · Notas` : 'Notas';
  for (const id of ['titulo', 'mover', 'borrar', 'ver-historial']) $(id).disabled = !nota;
}

// Abre el destino de un enlace; si no existe, crea la nota.
const seguir = intentar(async (destino, ancla) => {
  if (!destino) return ancla && irAAncla(ancla);
  const ruta = indice.resolverWiki(destino, nota.ruta);
  if (ruta && !esNota(ruta)) return avisar(`"${ruta}" es un archivo adjunto; ábrelo desde la carpeta de notas.`);
  if (ruta) return abrir(ruta, ancla);
  if (/^\.\.?\//.test(destino)) return avisar(`No existe: ${destino}`);
  // [[Proyecto/Nota]] va a ese proyecto; [[carpeta/Nota]], al proyecto de esta nota; [[Nota]], a su misma carpeta.
  const desdeRaiz = destino.startsWith('/') || proyectos().some(p => plano(p) === plano(proyectoDe(destino)));
  await crearNota(desdeRaiz ? destino : unir(destino.includes('/') ? proyectoDe(nota.ruta) : carpetaDe(nota.ruta), destino));
});
async function crearNota(ruta, texto = '') {
  if (!await guardarTodo()) return;
  const r = await api('POST', '/api/nota', { ruta: ruta.replace(/^\/+/, ''), texto });
  await cargarArbol();
  if (document.body.dataset.modo === 'leer' && !esCsv(r.ruta)) ponerModo('dividir');
  location.hash = hashDe(r.ruta);
  requestAnimationFrame(() => (esCsv(r.ruta) ? tabla : editor).enfocar());
}

// --- vista previa ---
const md = new MarkdownIt({ html: false, linkify: true });
md.inline.ruler.before('link', 'wiki', (st, silencio) => {
  const m = /^(!?)\[\[([^[\]\n]+)\]\]/.exec(st.src.slice(st.pos));
  if (!m) return false;
  if (!silencio) {
    const [camino, ...alias] = m[2].replace(/\\\|/g, '|').split('|');
    const [destino, ancla] = camino.split('#').map(x => x.trim());
    const ruta = destino ? indice.resolverWiki(destino, nota.ruta) : nota.ruta;
    if (m[1] && !ruta && /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(destino)) {
      st.push('text', '', 0).content = sinImagen(destino);
    } else if (m[1] && ruta && !esNota(ruta)) {
      st.push('imagen_local', 'img', 0).meta = { ruta, alt: destino };
    } else {
      const a = st.push('link_open', 'a', 1);
      a.meta = { wiki: true };
      a.attrs = [['href', ruta && esNota(ruta) ? hashDe(ruta, ancla) : '#'], ['data-destino', destino], ['data-ancla', ancla || '']];
      if (!ruta) a.attrs.push(['class', 'falta'], ['title', 'No existe todavía: haz clic para crearla']);
      st.push('text', '', 0).content = alias.join('|') || camino.replace('#', ' › ');
      st.push('link_close', 'a', -1);
    }
  }
  st.pos += m[0].length;
  return true;
});
md.inline.ruler.before('wiki', 'embebido', (st, s) => (st.src.startsWith('![[', st.pos) ? md.inline.ruler.__rules__.find(r => r.name === 'wiki').fn(st, s) : false));
// Las #etiquetas del texto se ven como tales; las que están dentro de un enlace o de código quedan igual.
md.core.ruler.push('etiquetas', st => {
  for (const b of st.tokens) {
    if (b.type !== 'inline' || !b.content.includes('#')) continue;
    let enlace = 0;
    b.children = b.children.flatMap((t, i, todos) => {
      if (t.type === 'link_open') enlace++; else if (t.type === 'link_close') enlace--;
      if (t.type !== 'text' || enlace || !t.content.includes('#')) return [t];
      const suelto = !i || /^(soft|hard)break$/.test(todos[i - 1].type); // pegada a otra cosa, como en **a**#b, no es etiqueta
      return partirEtiquetas(suelto ? t.content : `\0${t.content}`).map(p => {
        const n = new st.Token(p.etiqueta ? 'etiqueta' : 'text', '', 0);
        n.content = p.etiqueta ?? p.texto.replace('\0', '');
        return n;
      });
    });
  }
});
md.renderer.rules.etiqueta = (t, i) => {
  const e = md.utils.escapeHtml(t[i].content);
  return `<button class="etiqueta" data-etiqueta="${e}" title="Buscar las notas con esta etiqueta"><span>#</span>${e}</button>`;
};
const externa = u => /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(u);
const partir = u => u.split('#').map(x => { try { return decodeURIComponent(x); } catch { return x; } });
md.renderer.rules.imagen_local = (t, i) => `<img data-local="${md.utils.escapeHtml(t[i].meta.ruta)}" alt="${md.utils.escapeHtml(t[i].meta.alt)}">`;
const imagenNormal = md.renderer.rules.image;
md.renderer.rules.image = (t, i, o, env, self) => {
  const src = t[i].attrGet('src') || '';
  if (externa(src)) return imagenNormal(t, i, o, env, self);
  const ruta = indice.resolverMd(partir(src)[0], nota.ruta);
  const alt = md.utils.escapeHtml(t[i].content);
  return ruta ? `<img data-local="${md.utils.escapeHtml(ruta)}" alt="${alt}">` : `<em>${md.utils.escapeHtml(sinImagen(partir(src)[0]))}</em>`;
};
md.renderer.rules.link_open = (t, i, o, env, self) => {
  const href = t[i].attrGet('href') || '';
  if (!t[i].meta?.wiki) {
    if (externa(href)) { t[i].attrSet('target', '_blank'); t[i].attrSet('rel', 'noopener noreferrer'); }
    else {
      const [destino, ancla] = partir(href);
      const ruta = destino ? indice.resolverMd(destino, nota.ruta) : nota.ruta;
      t[i].attrSet('href', ruta && esNota(ruta) ? hashDe(ruta, ancla) : '#');
      t[i].attrSet('data-md', ruta || destino);
      if (!ruta) { t[i].attrSet('class', 'falta'); t[i].attrSet('title', 'No existe'); }
    }
  }
  return self.renderToken(t, i, o);
};

// --- diagramas: bloques ```mermaid y ```dbml ---
const bloqueNormal = md.renderer.rules.fence;
md.renderer.rules.fence = (t, i, o, env, self) => {
  const tipo = t[i].info.trim().split(/\s+/)[0].toLowerCase(), codigo = bloqueNormal(t, i, o, env, self);
  return ['mermaid', 'dbml'].includes(tipo) ? `<figure class="diagrama" data-tipo="${tipo}">${codigo}</figure>` : codigo;
};
const dibujos = new Map(); // tipo, tema y texto → { url, ancho, alto } o { error }; así no parpadean al escribir
const esOscuro = () => { const t = document.documentElement.dataset.tema; return t ? t === 'noche' : matchMedia('(prefers-color-scheme: dark)').matches; };
async function cargarDiagrama(figura) {
  const { tipo } = figura.dataset, texto = figura.querySelector('code').textContent, oscuro = esOscuro();
  const clave = `${tipo}\n${oscuro}\n${texto}`;
  if (dibujos.has(clave)) return ponerDiagrama(figura, dibujos.get(clave), tipo);
  let r;
  try {
    const { dibujar } = await import('./diagramas.js').catch(() => { throw Object.assign(new Error('No se pudo cargar el dibujante de diagramas. Recarga la página.'), { pasajero: true }); });
    const svg = await dibujar(tipo, texto, { oscuro });
    const [, ancho, alto] = /viewBox="[-\d.e]+[ ,]+[-\d.e]+[ ,]+([\d.e]+)[ ,]+([\d.e]+)"/.exec(svg) || [];
    // Como imagen: lo que venga dentro del SVG no se ejecuta ni toca la página, aunque la nota sea de otra persona.
    r = { url: `data:image/svg+xml;charset=utf-8,${q(svg)}`, ancho: Math.ceil(ancho) || 600, alto: Math.ceil(alto) || 400 };
  } catch (e) { r = { error: e.shortMessage || e.message, pasajero: e.pasajero }; }
  if (!r.pasajero) {
    if (dibujos.size >= 60) dibujos.delete(dibujos.keys().next().value);
    dibujos.set(clave, r);
  }
  if (figura.isConnected) ponerDiagrama(figura, r, tipo);
}
function ponerDiagrama(figura, { url, ancho, alto, error }, tipo) {
  if (error) return figura.append(el('figcaption', { className: 'falla' }, `No se puede dibujar. ${error}`));
  const alt = tipo === 'dbml' ? 'Modelo de base de datos' : 'Diagrama';
  const imagen = () => el('img', { src: url, alt, width: ancho, height: alto });
  figura.replaceChildren(el('button', { title: 'Ampliar', ariaLabel: `Ampliar: ${alt}`, onclick: () => {
    $('ampliado-imagen').replaceChildren(imagen());
    $('ampliado').showModal();
  } }, imagen()));
}
$('ampliado-cerrar').onclick = () => $('ampliado').close();
$('ampliado').addEventListener('click', e => { if (e.target === $('ampliado')) $('ampliado').close(); });

const sinImagen = r => (arbol.enLinea ? `[Imagen disponible solo en tu equipo: ${r}]` : `[No existe la imagen: ${r}]`);
const imagenes = new Map(); // ruta → promesa de URL blob; el token va en una cabecera, así que <img src> no sirve
function soltarImagenes() {
  for (const p of imagenes.values()) p.then(u => u && URL.revokeObjectURL(u));
  imagenes.clear();
}
function cargarImagen(img) {
  const ruta = img.dataset.local;
  if (!imagenes.has(ruta)) {
    imagenes.set(ruta, pedir('GET', `/api/imagen?ruta=${q(ruta)}`).then(r => r.blob()).then(b => URL.createObjectURL(b)).catch(() => null));
  }
  imagenes.get(ruta).then(u => { if (u) img.src = u; else img.replaceWith(el('em', {}, `[No se puede mostrar: ${ruta}]`)); });
}

let vistaPendiente;
function programarVista() { clearTimeout(vistaPendiente); vistaPendiente = setTimeout(pintarVista, 150); }
function pintarVista() {
  clearTimeout(vistaPendiente);
  if (!nota) return;
  if (enTabla()) return pintarPanel([]);
  const texto = editor.texto();
  if (document.body.dataset.modo !== 'editar') {
    const cuerpo = el('div');
    cuerpo.innerHTML = md.render(texto.slice(separarFrontmatter(texto).largo)); // html: false, el HTML de la nota sale escapado
    for (const li of cuerpo.querySelectorAll('li')) {
      const primero = li.firstElementChild?.tagName === 'P' ? li.firstElementChild.firstChild : li.firstChild;
      const m = primero?.nodeType === 3 && /^\[([ xX])\]\s+/.exec(primero.data.trimStart());
      if (!m) continue;
      primero.data = primero.data.trimStart().slice(m[0].length);
      li.classList.add('tarea');
      primero.before(el('input', { type: 'checkbox', disabled: true, checked: m[1] !== ' ' }));
    }
    cuerpo.querySelectorAll('img[data-local]').forEach(cargarImagen);
    $('vista').replaceChildren(cuerpo);
    cuerpo.querySelectorAll('figure.diagrama').forEach(cargarDiagrama);
  }
  pintarPanel(titulos(texto));
}
function buscarEtiqueta(e) {
  document.body.classList.remove('sin-lateral'); // los resultados salen ahí
  $('buscar').value = `#${e}`;
  buscar();
}
$('vista').addEventListener('click', e => {
  const tag = e.target.closest('[data-etiqueta]');
  if (tag) return buscarEtiqueta(tag.dataset.etiqueta);
  const a = e.target.closest('a');
  if (!a || a.target === '_blank' || e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  if (a.dataset.destino !== undefined) return seguir(a.dataset.destino, a.dataset.ancla);
  const ruta = a.dataset.md, ancla = /#.*#(.*)$/.exec(a.getAttribute('href'))?.[1];
  if (indice.porRuta.size && arbol.notas.some(n => n.ruta === ruta)) abrir(ruta, ancla && decodeURIComponent(ancla));
  else avisar(arbol.adjuntos.includes(ruta) ? `"${ruta}" es un archivo adjunto; ábrelo desde la carpeta de notas.` : `No existe: ${ruta}`);
});

function titulos(texto) {
  const { largo } = separarFrontmatter(texto);
  const base = texto.slice(0, largo).split('\n').length - 1;
  const crudas = texto.slice(largo).split('\n');
  return enmascararCodigo(texto.slice(largo)).split('\n').flatMap((l, i) => {
    const m = /^ {0,3}(#{1,6})\s+\S/.exec(l);
    return m ? [{ nivel: m[1].length, linea: base + i + 1, texto: crudas[i].replace(/^\s*#+\s+/, '').replace(/\s+#+\s*$/, '').replace(/[*_`]|\[\[|\]\]/g, '').trim() }] : [];
  });
}
function irATitulo(t, n) {
  if (document.body.dataset.modo !== 'leer') editor.irALinea(t.linea);
  // El orden de los títulos es el mismo en la vista, salvo los que markdown-it no reconozca como tales.
  const hs = [...$('vista').querySelectorAll('h1,h2,h3,h4,h5,h6')];
  (hs.find((h, i) => i >= n && plano(h.textContent) === plano(t.texto)) || hs[n])?.scrollIntoView({ block: 'start' });
}
// Acepta el título tal cual ([[Nota#Mi sección]]) o como ancla de markdown (#mi-sección).
function irAAncla(ancla) {
  const slug = s => plano(s).replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s+/g, '-');
  const lista = titulos(editor.texto());
  const n = lista.findIndex(t => slug(t.texto) === slug(ancla));
  if (n >= 0) requestAnimationFrame(() => requestAnimationFrame(() => irATitulo(lista[n], n)));
}

function pintarPanel(lista) {
  const nada = t => el('p', { className: 'nada' }, t);
  const llenar = (id, hijos, vacio) => $(id).replaceChildren(...(hijos.length ? hijos : [nada(vacio)]));
  const min = Math.min(...lista.map(t => t.nivel));
  llenar('indice', lista.map((t, n) => {
    const b = el('button', { className: 'fila', onclick: () => irATitulo(t, n) }, t.texto);
    b.style.paddingLeft = `${8 + (t.nivel - min) * 12}px`;
    return b;
  }), 'Sin títulos');
  llenar('entrantes', (nota?.entrantes || []).map(e => el('button', { className: 'fila', title: e.ruta, onclick: () => abrir(e.ruta) },
    sinMd(nombreDe(e.ruta)), ...e.lineas.map(l => el('small', {}, l)))), 'Ninguna nota todavía');
  const vistos = new Map();
  if (nota) for (const e of enlacesDe(nota.ruta, editor.texto())) {
    const ruta = indice.resolver(e, nota.ruta);
    if (ruta !== nota.ruta) vistos.set(ruta || `?${e.destino}`, { ...e, ruta });
  }
  llenar('salientes', [...vistos.values()].map(e => el('button', {
    className: `fila${e.ruta ? '' : ' falta'}`, title: e.ruta || 'No existe todavía',
    onclick: () => (e.ruta && esNota(e.ruta) ? abrir(e.ruta) : e.tipo === 'wiki' ? seguir(e.destino) : avisar(`No se puede abrir: ${e.destino}`)),
  }, e.ruta ? sinMd(nombreDe(e.ruta)) : e.destino)), 'Sin enlaces');
  pintarCercanas([...vistos.values()]);
}

// --- lista de notas ---
async function cargarArbol() {
  arbol = await api('GET', '/api/arbol');
  indice = new Indice([...arbol.notas.map(n => n.ruta), ...arbol.adjuntos]);
  $('proyecto').title = arbol.ruta;
  if (arbol.enLinea) {
    $('nuevo-proyecto').hidden = !arbol.yo.general;
    $('ver-historial').hidden = $('pie').hidden = false;
    $('ver-memorias').hidden = !arbol.yo.memorias;
    if (!$('pie').children.length) $('pie').append(el('button', { onclick: intentar(abrirBorradas) }, 'Notas borradas'));
  }
  pintarPerfil();
  const suyos = proyectos();
  ponerProyecto(suyos.includes(proyecto) ? proyecto : !enRaiz() && suyos.length === 1 ? suyos[0] : '');
}
// En línea, los proyectos y las notas sueltas son solo del administrador general.
const enRaiz = () => !arbol.enLinea || arbol.yo.general;
const proyectos = () => arbol.carpetas.filter(c => !c.includes('/')).sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
const enProyecto = r => !proyecto || proyectoDe(r) === proyecto;

// Muestra solo las carpetas, notas y etiquetas de un proyecto ('' = todos).
function ponerProyecto(p) {
  if (p !== proyecto) { enTodos = false; ultimaVisible = undefined; }
  proyecto = p;
  memoria.guardar('proyecto', p);
  $('proyecto').replaceChildren(el('option', { value: '' }, 'Todos los proyectos'), ...proyectos().map(x => el('option', { value: x }, x)));
  $('proyecto').value = p;
  for (const id of ['nueva-nota', 'nueva-carpeta', 'subir']) $(id).disabled = !p && !enRaiz();
  pintarAlcance();
  pintarArbol();
  pintarEtiquetas();
  if ($('buscar').value.trim()) buscar();
  if (conexiones) pintarGrafo();
  if (memorias.visible()) intentar(memorias.actualizar)();
}
function pintarAlcance() {
  document.querySelectorAll('.en-todos').forEach(c => { c.checked = enTodos; });
  $('alcance-rapido').hidden = !proyecto;
  $('alcance-buscar').hidden = !proyecto || !$('buscar').value.trim();
}
document.querySelectorAll('.en-todos').forEach(c => c.addEventListener('change', () => {
  enTodos = c.checked;
  pintarAlcance();
  if ($('rapido').open) { elegida = 0; pintarRapido(); $('rapido-texto').focus(); }
  if ($('buscar').value.trim()) buscar();
}));
$('proyecto').addEventListener('change', intentar(async () => {
  const p = $('proyecto').value;
  if (!await guardarTodo()) { $('proyecto').value = proyecto; return; }
  ponerProyecto(p);
  if (!conexiones && !memorias.visible()) abrirInicio(); // con el grafo o las memorias a la vista, solo cambia lo que muestra
}));
// Al cambiar de proyecto, abre su nota de inicio si la que estaba abierta es de otro.
function abrirInicio() {
  if (!proyecto || (nota && enProyecto(nota.ruta))) return;
  const suyas = arbol.notas.map(n => n.ruta).filter(enProyecto);
  const inicio = suyas.find(r => plano(r) === plano(`${proyecto}/Inicio.md`)) ?? suyas[0];
  if (inicio) abrir(inicio); else cerrar();
}

// --- grafo ---
let conexiones = null; // { enlaces, faltan, memorias }, mientras el grafo está a la vista
const abrirNodo = n => n.memoria ? mostrarMemorias(`#n${n.memoria}`) : n.repo !== undefined ? mostrarMemorias('', n.repo) : abrir(n.falta ? n.origen : n.id); // de una nota por crear se abre la que la menciona, donde está el enlace
const grafo = crearGrafo($('grafo-canvas'), { alElegir: abrirNodo });
const cercanas = crearGrafo($('cercanas-canvas'), { alElegir: abrirNodo, compacto: true });
const COLORES = 8;
// El color de un proyecto no depende de los filtros; del noveno en adelante comparten el gris.
function colorDe(p) { const i = proyectos().indexOf(p); return i >= 0 && i < COLORES ? `--g${i}` : '--suave'; }
const nodoDe = ruta => ({
  id: ruta, texto: sinMd(nombreDe(ruta)), titulo: sinMd(ruta).replaceAll('/', ' / '), grupo: colorDe(proyectoDe(ruta)), color: colorDe(proyectoDe(ruta)), actual: ruta === nota?.ruta,
});
const nodoFalta = (origen, destino) => ({
  id: `?${proyectoDe(origen)}/${plano(destino)}`, texto: nombreDe(destino), falta: true, origen, titulo: `${destino}: no existe todavía. La menciona ${sinMd(nombreDe(origen))}`,
});

const cargarGrafo = intentar(async () => {
  const [r, m] = await Promise.all([api('GET', '/api/grafo'), arbol.yo?.memorias && $('grafo-memorias').checked ? api('GET', '/api/memorias-grafo') : { memorias: [] }]);
  if (!conexiones) return;
  conexiones = { ...r, memorias: m.memorias, hayMas: m.hayMas };
  pintarGrafo();
});
// Las memorias cuelgan de su repositorio, y este, de la nota principal de su proyecto. También se unen a las notas que mencionan.
// Con un filtro de etiqueta quedan solo las que mencionan alguna de las notas a la vista.
function memoriasDelGrafo(propias, conEtiqueta) {
  const nodos = new Map(), enlaces = [], lista = $('grafo-memorias').checked ? conexiones.memorias : [];
  const cortos = nombresCortos([...new Set(lista.map(m => m.proyecto))]);
  for (const m of lista) {
    const notas = [...new Set(m.enlaces.map(d => indice.resolverWiki(d, '')).filter(r => propias.has(r)))];
    const deAqui = !conEtiqueta && m.notas && (!proyecto || m.notas === proyecto);
    if (!deAqui && !notas.length) continue;
    const color = m.notas ? colorDe(m.notas) : '--suave', id = `#n${m.id}`, titulo = tituloDe(m.texto);
    nodos.set(id, { id, memoria: m.id, forma: 'rombo', fijada: m.estado === 'fijada', radio: m.estado === 'fijada' ? 9 : 6, grupo: color, color, texto: titulo, titulo: `Memoria ${id}${m.estado ? ` (${m.estado})` : ''}, ${m.creado.slice(0, 10)}: ${resumen(m.texto, 160)}` });
    for (const r of notas) enlaces.push({ desde: id, hacia: r });
    if (!deAqui) continue;
    const repo = `repo:${m.proyecto}`;
    if (!nodos.has(repo)) {
      nodos.set(repo, { id: repo, repo: m.proyecto, forma: 'cuadro', radio: 8, grupo: color, color, texto: cortos.get(m.proyecto), titulo: `Repositorio ${m.proyecto}` });
      const principal = ['BITACORA.md', 'Inicio.md'].map(n => [...propias].find(r => plano(r) === plano(`${m.notas}/${n}`))).find(Boolean);
      if (principal) enlaces.push({ desde: repo, hacia: principal });
    }
    enlaces.push({ desde: id, hacia: repo });
  }
  return { nodos: [...nodos.values()], enlaces };
}
function pintarGrafo() {
  const etiquetas = new Map();
  for (const n of arbol.notas) if (enProyecto(n.ruta)) for (const e of n.etiquetas) if (!etiquetas.has(plano(e))) etiquetas.set(plano(e), e);
  const elegida = $('grafo-etiqueta').value;
  $('grafo-etiqueta').replaceChildren(el('option', { value: '' }, 'Todas'),
    ...[...etiquetas].sort((a, b) => a[1].localeCompare(b[1], 'es')).map(([k, e]) => el('option', { value: k }, `#${e}`)));
  $('grafo-etiqueta').value = etiquetas.has(elegida) ? elegida : '';
  const etiqueta = $('grafo-etiqueta').value;

  const propias = new Set(arbol.notas.filter(n => enProyecto(n.ruta)
    && (!etiqueta || n.etiquetas.some(e => plano(e) === etiqueta || plano(e).startsWith(`${etiqueta}/`)))).map(n => n.ruta));
  const enlaces = conexiones.enlaces.filter(e => propias.has(e.desde) && propias.has(e.hacia));
  const porCrear = new Map();
  if ($('grafo-faltan').checked) for (const f of conexiones.faltan) if (propias.has(f.desde)) {
    const n = nodoFalta(f.desde, f.destino);
    if (!porCrear.has(n.id)) porCrear.set(n.id, n);
    enlaces.push({ desde: f.desde, hacia: n.id });
  }
  const deMemorias = memoriasDelGrafo(propias, !!etiqueta), cuantas = deMemorias.nodos.filter(n => n.memoria).length;
  enlaces.push(...deMemorias.enlaces);
  const unidas = new Set(enlaces.flatMap(e => [e.desde, e.hacia]));
  const visibles = [...propias].filter(r => $('grafo-sueltas').checked || unidas.has(r));
  // Si dos notas se llaman igual (cada proyecto tiene su Inicio), se agrega de dónde es cada una.
  const iguales = new Map();
  for (const r of visibles) { const k = plano(nombreDe(r)); iguales.set(k, (iguales.get(k) ?? 0) + 1); }
  const conOrigen = r => { const n = nodoDe(r), c = carpetaDe(r); return iguales.get(plano(nombreDe(r))) > 1 && c ? { ...n, texto: `${n.texto} (${nombreDe(c)})` } : n; };
  grafo.poner([...visibles.map(conOrigen), ...porCrear.values(), ...deMemorias.nodos], enlaces);

  const contar = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const cuenta = `${contar(visibles.length, 'nota', 'notas')}, ${cuantas ? `${contar(cuantas, 'memoria', 'memorias')}${conexiones.hayMas ? ' (las más recientes)' : ''}, ` : ''}${contar(enlaces.length, 'enlace', 'enlaces')}`;
  $('grafo-cuenta').textContent = cuenta;
  $('grafo-canvas').setAttribute('aria-label', `Grafo de notas: ${cuenta}. Las mismas notas están en la lista lateral.`);
  $('grafo-vacio').hidden = visibles.length + cuantas > 0;
  $('grafo-vacio').textContent = propias.size ? 'Ninguna de estas notas tiene enlaces. Escribe [[ en una nota para enlazar otra.' : 'No hay notas para mostrar.';
  // La leyenda, y al pasar por un proyecto se destacan sus notas: así no todo depende de distinguir el color.
  const presentes = proyecto ? [] : [...new Set(visibles.map(r => colorDe(proyectoDe(r))))];
  const nombres = c => (c === '--suave' ? (proyectos().length > COLORES ? 'Otros proyectos y notas sueltas' : 'Notas sueltas') : proyectos()[+c.slice(3)]);
  grafo.destacar(null);
  const figuras = cuantas ? [['circulo', 'Nota'], ['cuadro', 'Repositorio'], ['rombo', 'Memoria']].map(([f, t]) => el('span', {}, el('i', { className: f }), t)) : [];
  $('grafo-leyenda').replaceChildren(...figuras, ...(presentes.length > 1 ? presentes.sort((a, b) => (a === '--suave') - (b === '--suave') || a.localeCompare(b)).map(c => {
    const punto = el('i'); punto.style.background = `var(${c})`;
    const quitar = () => grafo.destacar(null), poner = () => grafo.destacar(c);
    return c === '--suave' ? el('span', { onmouseenter: poner, onmouseleave: quitar }, punto, nombres(c))
      : el('button', { title: 'Ver solo este proyecto', onmouseenter: poner, onmouseleave: quitar, onfocus: poner, onblur: quitar, onclick: () => ponerProyecto(nombres(c)) }, punto, nombres(c));
  }) : []));
}
async function mostrarGrafo() {
  if (!await guardarTodo()) return; // para que incluya los enlaces recién escritos
  ocultarMemorias();
  conexiones = { enlaces: [], faltan: [], memorias: [] };
  $('grafo-memorias-opcion').hidden = !arbol.yo?.memorias;
  document.body.classList.add('con-grafo');
  $('grafo').hidden = false;
  $('ver-grafo').setAttribute('aria-pressed', 'true');
  await cargarGrafo();
}
function ocultarGrafo() {
  if (!conexiones) return;
  conexiones = null;
  document.body.classList.remove('con-grafo');
  $('grafo').hidden = true;
  $('ver-grafo').setAttribute('aria-pressed', 'false');
  editor.remedir();
}
const cerrarGrafo = () => { ocultarGrafo(); abrirInicio(); };
$('ver-grafo').onclick = () => (conexiones ? cerrarGrafo() : mostrarGrafo());
$('grafo-cerrar').onclick = cerrarGrafo;
$('grafo-mas').onclick = () => grafo.acercar(1.3);
$('grafo-menos').onclick = () => grafo.acercar(1 / 1.3);
$('grafo-ajustar').onclick = () => grafo.ajustar();
$('grafo-etiqueta').addEventListener('change', pintarGrafo);
for (const id of ['grafo-sueltas', 'grafo-faltan']) {
  $(id).checked = memoria.leer(id, true);
  $(id).addEventListener('change', () => { memoria.guardar(id, $(id).checked); pintarGrafo(); });
}
$('grafo-memorias').checked = memoria.leer('grafo-memorias', true);
$('grafo-memorias').addEventListener('change', () => { memoria.guardar('grafo-memorias', $('grafo-memorias').checked); cargarGrafo(); });
addEventListener('keydown', e => { if (e.key === 'Escape' && conexiones && !document.querySelector('dialog[open], :popover-open')) cerrarGrafo(); });

// --- memorias de la bitácora (solo en línea) ---
const memorias = crearMemorias({
  $, el, api, q, intentar, preguntar, resaltado: (...a) => resaltado(...a), fecha: iso => fecha(iso),
  abrirEnlace(destino) {
    const ruta = indice.resolverWiki(destino.split('#')[0].trim(), '');
    if (ruta && esNota(ruta)) abrir(ruta); else avisar(`No existe la nota: ${destino}`);
  },
  alcance: () => proyecto,
  verTodos: () => ponerProyecto(''),
  crearDesde: ({ titulo, texto, alCrear, proyecto: suyo }) => preguntar('Nota nueva: proyecto y nombre', {
    valor: `${conBarra(suyo && proyectos().includes(suyo) ? suyo : proyecto)}${titulo}`, aceptar: 'Convertir en nota',
    hacer: async v => {
      if (!await guardarTodo()) throw new Error('Primero hay que resolver los cambios sin guardar de la nota abierta.');
      const { ruta } = await api('POST', '/api/nota', { ruta: exigir(v), texto: texto(sinMd(nombreDe(v))) });
      let falla;
      try { await alCrear(ruta); } catch (e) { falla = e; }
      await cargarArbol();
      abrir(ruta);
      if (falla) avisar(`La nota se creó, pero la memoria quedó como estaba: ${falla.message}`);
    },
  }),
});
function ocultarMemorias() { if (memorias.ocultar()) editor.remedir(); }
const mostrarMemorias = intentar(async (consulta, repo) => {
  if (!await guardarTodo()) return;
  ocultarGrafo();
  await memorias.mostrar(consulta, repo);
});
const cerrarMemorias = () => { ocultarMemorias(); abrirInicio(); };
$('ver-memorias').onclick = () => (memorias.visible() ? cerrarMemorias() : mostrarMemorias());
$('memorias-cerrar').onclick = cerrarMemorias;

// El grafo pequeño del panel: la nota abierta y las que enlaza o la enlazan. `salientes`: [{ ruta, tipo, destino }]
function pintarCercanas(salientes) {
  const nodos = new Map();
  if (nota) {
    for (const e of nota.entrantes || []) nodos.set(e.ruta, nodoDe(e.ruta));
    for (const e of salientes) {
      if (e.ruta ? !esNota(e.ruta) : e.tipo !== 'wiki') continue;
      const n = e.ruta ? nodoDe(e.ruta) : nodoFalta(nota.ruta, e.destino);
      nodos.set(n.id, n);
    }
  }
  $('cercanas').hidden = !nodos.size;
  if (!nodos.size) return cercanas.poner([], []);
  cercanas.poner([nodoDe(nota.ruta), ...nodos.values()], [...nodos.keys()].map(id => ({ desde: nota.ruta, hacia: id })));
}

function pintarEtiquetas() {
  const cuenta = new Map();
  for (const n of arbol.notas) if (enProyecto(n.ruta)) for (const e of n.etiquetas) {
    const k = plano(e);
    cuenta.set(k, { texto: cuenta.get(k)?.texto ?? e, n: (cuenta.get(k)?.n ?? 0) + 1 });
  }
  $('etiquetas').replaceChildren(...[...cuenta.values()].sort((a, b) => b.n - a.n || a.texto.localeCompare(b.texto)).map(x =>
    el('button', { className: 'etiqueta', title: `#${x.texto}`, onclick: () => buscarEtiqueta(x.texto) }, x.texto, el('small', {}, String(x.n)))));
}

const abiertas = new Set(memoria.leer('abiertas', []));
let ultimaVisible;
function pintarArbol() {
  if (nota && nota.ruta !== ultimaVisible) { // deja a la vista la nota abierta
    for (let c = carpetaDe(nota.ruta); c; c = carpetaDe(c)) abiertas.add(c);
  }
  const orden = (a, b) => nombreDe(a).localeCompare(nombreDe(b), 'es', { numeric: true });
  const dentro = new Map([['', { carpetas: [], notas: [] }], ...arbol.carpetas.map(c => [c, { carpetas: [], notas: [] }])]);
  arbol.carpetas.forEach(c => dentro.get(carpetaDe(c)).carpetas.push(c));
  arbol.notas.forEach(n => dentro.get(carpetaDe(n.ruta)).notas.push(n.ruta));
  const arrastrable = (e, ruta) => {
    e.draggable = true;
    e.addEventListener('dragstart', ev => { ev.stopPropagation(); ev.dataTransfer.setData('application/x-nota', ruta); ev.dataTransfer.effectAllowed = 'move'; });
    return e;
  };
  const rama = c => [
    ...dentro.get(c).carpetas.sort(orden).map(sub => {
      const boton = (t, titulo, f) => el('button', { title: titulo, ariaLabel: `${titulo}: ${nombreDe(sub)}`, onclick: ev => { ev.preventDefault(); ev.stopPropagation(); f(); } }, t);
      const s = arrastrable(el('summary', { title: sub }, el('span', {}, nombreDe(sub)),
        boton('+', 'Nueva nota aquí', () => pedirNota(sub)),
        ...(enRaiz() || sub.includes('/') ? [boton('✎', 'Renombrar o mover', () => pedirMover(sub)), boton('✕', 'Borrar', () => pedirBorrar(sub))] : [])), sub);
      const d = el('details', { open: abiertas.has(sub) }, s, el('div', {}, ...rama(sub)));
      d.addEventListener('toggle', () => { d.open ? abiertas.add(sub) : abiertas.delete(sub); memoria.guardar('abiertas', [...abiertas]); });
      recibir(s, sub);
      return d;
    }),
    ...dentro.get(c).notas.sort(orden).map(r => {
      const b = arrastrable(el('button', { className: `fila${r === nota?.ruta ? ' actual' : ''}`, title: r, onclick: () => abrir(r) }, sinMd(nombreDe(r))), r);
      if (r === nota?.ruta) b.setAttribute('aria-current', 'page');
      return b;
    }),
  ];
  const y = $('arbol').scrollTop;
  const hijos = rama(dentro.has(proyecto) ? proyecto : '');
  $('arbol').replaceChildren(...(hijos.length ? hijos : [el('p', { className: 'nada' }, proyecto ? 'El proyecto está vacío' : 'Todavía no hay notas')]));
  $('arbol').scrollTop = y;
  if (nota?.ruta !== ultimaVisible) $('arbol').querySelector('.actual')?.scrollIntoView({ block: 'nearest' });
  ultimaVisible = nota?.ruta;
}
function recibir(e, destino) { // destino: una carpeta o una función que la entrega
  e.addEventListener('dragover', ev => {
    if (!['application/x-nota', 'Files'].some(x => ev.dataTransfer.types.includes(x))) return;
    ev.preventDefault(); ev.stopPropagation(); e.classList.add('destino');
  });
  e.addEventListener('dragleave', () => e.classList.remove('destino'));
  e.addEventListener('drop', intentar(async ev => {
    const ruta = ev.dataTransfer.getData('application/x-nota');
    e.classList.remove('destino');
    const archivos = [...ev.dataTransfer.files];
    if (!ruta && !archivos.length) return;
    const carpeta = typeof destino === 'function' ? destino() : destino;
    ev.preventDefault(); ev.stopPropagation();
    if (!ruta) return pedirSubir(archivos, carpeta);
    if (carpetaDe(ruta) !== carpeta && ruta !== carpeta) await mover(ruta, unir(carpeta, nombreDe(ruta)));
  }));
}
recibir($('arbol'), () => proyecto);
// Un archivo soltado fuera de la lista haría que el navegador saliera de la app.
for (const t of ['dragover', 'drop']) addEventListener(t, e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });

// --- subir archivos .csv y .md ---
function pedirSubir(archivos, carpeta) {
  const sirven = archivos.filter(a => esNota(a.name)), otros = archivos.length - sirven.length;
  if (!sirven.length) return avisar('Solo se pueden subir archivos .csv y .md.');
  const que = sirven.length === 1 ? `"${sirven[0].name}"` : `${sirven.length} archivos`;
  preguntar(`Subir ${que} a esta carpeta${otros ? ` (se ${otros === 1 ? 'omite 1 que no es' : `omiten ${otros} que no son`} .csv ni .md)` : ''}`, {
    valor: carpeta, aceptar: 'Subir',
    hacer: async v => {
      const destino = v.replace(/^\/+|\/+$/g, '');
      if (!destino && !enRaiz()) throw new Error('Escribe el proyecto donde va.');
      if (!await guardarTodo()) throw new Error('Primero hay que resolver los cambios sin guardar de la nota abierta.');
      const subidas = [], fallas = [];
      for (const a of sirven) {
        try { subidas.push((await api('POST', '/api/nota', { ruta: unir(destino, nombreArchivo(a.name)), texto: decodificar(await a.arrayBuffer()) })).ruta); }
        catch (e) { fallas.push(`${a.name}: ${e.message}`); }
      }
      if (!subidas.length) throw new Error(fallas.join('. '));
      await cargarArbol();
      abrir(subidas[0]);
      if (fallas.length) avisar(`Se ${subidas.length === 1 ? 'subió 1 archivo' : `subieron ${subidas.length} archivos`}. No se pudo con: ${fallas.join('. ')}`);
    },
  });
}
$('subir').onclick = () => $('subir-archivos').click();
$('subir-archivos').addEventListener('change', e => {
  const archivos = [...e.target.files];
  e.target.value = ''; // para poder elegir el mismo otra vez
  if (archivos.length) pedirSubir(archivos, nota && enProyecto(nota.ruta) ? carpetaDe(nota.ruta) : proyecto);
});

// --- mover, crear y borrar ---
async function mover(desde, hacia) {
  if (!await guardarTodo()) throw new Error('Primero hay que resolver los cambios sin guardar de la nota abierta.');
  const r = await api('POST', '/api/mover', { desde, hacia });
  if (abiertas.delete(desde)) abiertas.add(r.ruta);
  if (proyecto === desde) proyecto = r.ruta;
  await cargarArbol();
  if (nota) {
    const ruta = nota.ruta === desde ? r.ruta : nota.ruta.startsWith(`${desde}/`) ? r.ruta + nota.ruta.slice(desde.length) : nota.ruta;
    if (ruta !== nota.ruta) { nota.ruta = ruta; history.replaceState(null, '', hashDe(ruta)); }
    await mostrar(ruta, { conservarVista: true });
  }
  if (r.fallidas?.length) avisar(`Se movió, pero no se pudieron corregir los enlaces de: ${r.fallidas.join(', ')}`);
  else if (r.corregidas) estado(`Enlaces corregidos en ${r.corregidas} ${r.corregidas === 1 ? 'nota' : 'notas'}`);
}

let responder;
// Muestra un diálogo. `hacer(valor)` corre al aceptar; si falla, el error se muestra ahí mismo.
function preguntar(texto, { valor, carpetas = arbol.carpetas, aceptar = 'Aceptar', hacer }) {
  $('pregunta-texto').textContent = texto;
  $('pregunta-valor').hidden = valor === undefined;
  $('pregunta-valor').value = valor ?? '';
  $('pregunta-si').textContent = aceptar;
  $('carpetas').replaceChildren(...carpetas.map(c => el('option', { value: c })));
  $('pregunta-error').textContent = '';
  responder = hacer;
  $('pregunta').showModal();
  if (valor === undefined) $('pregunta-no').focus();
  else { $('pregunta-valor').focus(); $('pregunta-valor').setSelectionRange(valor.length, valor.length); }
}
$('pregunta').querySelector('form').addEventListener('submit', async e => {
  e.preventDefault();
  $('pregunta-si').disabled = true;
  try { await responder($('pregunta-valor').value.trim()); $('pregunta').close(); }
  catch (err) { $('pregunta-error').textContent = err.message; }
  $('pregunta-si').disabled = false;
});
$('pregunta-no').onclick = () => $('pregunta').close();

const exigir = v => { if (!v || v.endsWith('/')) throw new Error('Escribe un nombre.'); return v; };
const conBarra = c => (c ? `${c}/` : '');
// Al crear, las rutas se escriben sin el proyecto abierto.
const sinProyecto = r => (proyecto ? r.slice(proyecto.length + 1) : r);
const carpetasPropias = () => arbol.carpetas.filter(c => !proyecto || c.startsWith(`${proyecto}/`)).map(sinProyecto);
const donde = () => (proyecto ? ` en ${proyecto}` : '');
const pedirNota = carpeta => preguntar(`Nombre de la nota${donde()} (puedes incluir la carpeta; con .csv al final, una tabla)`, {
  valor: conBarra(sinProyecto(carpeta)), carpetas: carpetasPropias(), aceptar: 'Crear', hacer: v => crearNota(unir(proyecto, exigir(v))),
});
const pedirMover = ruta => preguntar('Nueva ubicación y nombre, partiendo por el proyecto', {
  valor: sinMd(ruta), aceptar: 'Mover', hacer: v => mover(ruta, exigir(v)),
});
const pedirBorrar = ruta => preguntar(`¿Enviar "${sinMd(ruta)}" a la papelera?`, {
  aceptar: 'Enviar a la papelera',
  hacer: async () => {
    const abierta = nota && (nota.ruta === ruta || nota.ruta.startsWith(`${ruta}/`));
    if (abierta && !await guardarTodo()) throw new Error('Primero hay que resolver los cambios sin guardar.');
    const r = await api('POST', '/api/borrar', { ruta });
    if (abierta) cerrar();
    await cargarArbol();
    avisar(r.mensaje);
  },
});
$('nueva-nota').onclick = () => pedirNota(nota && enProyecto(nota.ruta) ? carpetaDe(nota.ruta) : proyecto);
$('nueva-carpeta').onclick = () => preguntar(`Nombre de la carpeta${donde()}`, {
  valor: '', carpetas: carpetasPropias(), aceptar: 'Crear', hacer: async v => { abiertas.add((await api('POST', '/api/carpeta', { ruta: unir(proyecto, exigir(v)) })).ruta); await cargarArbol(); },
});
$('nuevo-proyecto').onclick = () => preguntar('Nombre del proyecto', {
  valor: '', carpetas: [], aceptar: 'Crear',
  hacer: async v => {
    if (!await guardarTodo()) throw new Error('Primero hay que resolver los cambios sin guardar de la nota abierta.');
    const r = await api('POST', '/api/proyecto', { nombre: exigir(v) });
    proyecto = r.nombre;
    await cargarArbol();
    abrir(r.ruta);
  },
});
$('mover').onclick = () => pedirMover(nota.ruta);
$('borrar').onclick = () => pedirBorrar(nota.ruta);

const renombrar = intentar(async () => {
  if (!nota) return;
  const t = $('titulo').value.trim(), actual = nota.ruta;
  if (!t || t === sinMd(nombreDe(actual))) return pintarCabecera();
  try {
    if (t.includes('/')) throw new Error('El título no puede llevar "/". Para cambiar de carpeta usa Mover.');
    await mover(actual, unir(carpetaDe(actual), conExtension(actual, t)));
  } catch (e) { pintarCabecera(); throw e; }
});
$('titulo').addEventListener('blur', renombrar);
$('titulo').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); (enTabla() ? tabla : editor).enfocar(); }
  if (e.key === 'Escape') { pintarCabecera(); e.target.blur(); }
});

// --- buscador ---
function resaltado(texto, terminos) {
  const nfc = texto.normalize('NFC'), p = plano(nfc);
  const salida = [];
  let pos = 0;
  while (pos < nfc.length) {
    const sig = terminos.map(t => [p.indexOf(t, pos), t.length]).filter(([i]) => i >= 0).sort((a, b) => a[0] - b[0] || b[1] - a[1])[0];
    if (!sig) break;
    salida.push(nfc.slice(pos, sig[0]), el('mark', {}, nfc.slice(sig[0], sig[0] + sig[1])));
    pos = sig[0] + sig[1];
  }
  return [...salida, nfc.slice(pos)];
}
let busqueda = 0;
const buscar = intentar(async () => {
  const consulta = $('buscar').value.trim(), mia = ++busqueda;
  $('arbol').hidden = !!consulta;
  $('resultados').hidden = !consulta;
  pintarAlcance();
  if (!consulta) return;
  const [r, m] = await Promise.all([
    api('GET', `/api/buscar?q=${q(consulta)}${proyecto && !enTodos ? `&proyecto=${q(proyecto)}` : ''}`),
    arbol.yo?.memorias && !consulta.includes('#') ? api('GET', `/api/memorias?limite=10&estado=todas&q=${q(consulta)}${proyecto && !enTodos ? `&notas=${q(proyecto)}` : ''}`) : { memorias: [] },
  ]);
  if (mia !== busqueda) return;
  const terminos = plano(consulta).split(/\s+/).filter(t => t && t[0] !== '#');
  $('resultados').replaceChildren(...(r.length ? r.map(x => el('button', { className: 'fila resultado', title: x.ruta, onclick: () => abrir(x.ruta) },
    ...resaltado(sinMd(nombreDe(x.ruta)), terminos), x.carpeta ? el('small', {}, x.carpeta) : null, x.linea ? el('small', {}, ...resaltado(x.linea, terminos)) : null))
    : [el('p', { className: 'nada' }, m.memorias.length ? 'Sin resultados en las notas' : 'Sin resultados')]),
  ...(m.memorias.length ? [el('h2', {}, `Memorias${m.hayMas ? ' (10 de ellas)' : ''}`), ...m.memorias.map(x => el('button', { className: 'fila resultado', onclick: () => { if (enTodos) ponerProyecto(''); mostrarMemorias(consulta); } },
    ...resaltado(resumen(x.texto, 140), terminos), el('small', {}, `${x.creado.slice(0, 10)}${x.estado ? ` · ${x.estado}` : ''} · ${x.proyecto}`)))] : []));
});
let esperaBusqueda;
$('buscar').addEventListener('input', () => { clearTimeout(esperaBusqueda); esperaBusqueda = setTimeout(buscar, 120); });

// --- abrir rápido (⌘K) ---
let opciones = [], elegida = 0;
function pintarRapido() {
  const crudo = $('rapido-texto').value.trim(), t = plano(crudo).split(/\s+/).filter(Boolean);
  const puntos = r => { const n = plano(sinMd(nombreDe(r))), c = t.join(' '); return n === c ? 3 : n.startsWith(c) ? 2 : t.every(x => n.includes(x)) ? 1 : 0; };
  opciones = arbol.notas.map(n => n.ruta).filter(r => (enTodos || enProyecto(r)) && t.every(x => plano(sinMd(r)).includes(x)))
    .sort((a, b) => puntos(b) - puntos(a) || a.length - b.length || a.localeCompare(b)).slice(0, 30).map(ruta => ({ ruta }));
  const nuevaRuta = unir(proyecto, crudo);
  if (crudo && (proyecto || enRaiz() || crudo.includes('/')) && !arbol.notas.some(n => plano(sinMd(n.ruta)) === plano(sinMd(nuevaRuta)))) opciones.push({ crear: nuevaRuta, texto: crudo });
  elegida = Math.max(0, Math.min(elegida, opciones.length - 1));
  $('rapido-lista').replaceChildren(...opciones.map((o, i) => {
    const li = el('li', { id: `op${i}`, role: 'option', onclick: () => elegir(i) },
      o.crear ? `Crear "${o.texto}"${donde()}` : sinMd(nombreDe(o.ruta)), o.ruta ? el('small', {}, carpetaDe(o.ruta)) : null);
    li.setAttribute('aria-selected', String(i === elegida));
    return li;
  }));
  $('rapido-texto').setAttribute('aria-activedescendant', `op${elegida}`);
  $('rapido-lista').children[elegida]?.scrollIntoView({ block: 'nearest' });
}
const elegir = intentar(async i => {
  const o = opciones[i];
  $('rapido').close();
  if (o?.crear) await crearNota(o.crear); else if (o) abrir(o.ruta);
});
$('rapido-texto').addEventListener('input', () => { elegida = 0; pintarRapido(); });
$('rapido-texto').addEventListener('keydown', e => {
  if (e.isComposing) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); elegida += e.key === 'ArrowDown' ? 1 : -1; pintarRapido(); }
  if (e.key === 'Enter') { e.preventDefault(); elegir(elegida); }
});
$('rapido').addEventListener('click', e => { if (e.target === $('rapido')) $('rapido').close(); });

// --- vista y teclado ---
function ponerModo(m) {
  document.body.dataset.modo = m;
  document.querySelectorAll('#modos button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.modo === m)));
  memoria.guardar('modo', m);
  editor.remedir();
  pintarVista();
}
$('modos').addEventListener('click', e => { if (e.target.dataset.modo) ponerModo(e.target.dataset.modo); });
for (const [boton, clase] of [['ver-lateral', 'sin-lateral'], ['ver-panel', 'sin-panel']]) {
  document.body.classList.toggle(clase, memoria.leer(clase, clase === 'sin-lateral' && innerWidth <= 720));
  $(boton).onclick = () => { memoria.guardar(clase, document.body.classList.toggle(clase)); editor.remedir(); };
}
addEventListener('keydown', e => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || ['pregunta', 'personas', 'historial', 'llaves', 'ampliado', 'memoria', 'repos'].some(id => $(id).open)) return;
  const k = e.key.toLowerCase();
  if (k === 'k') { e.preventDefault(); if (!$('rapido').open) { $('rapido-texto').value = ''; elegida = 0; enTodos = false; pintarAlcance(); pintarRapido(); $('rapido').showModal(); } }
  if ((k === 'b' || k === 'i') && $('editor').contains(document.activeElement)) { e.preventDefault(); e.stopPropagation(); dar(k === 'b' ? 'negrita' : 'cursiva'); }
  if (k === 's') { e.preventDefault(); guardar(); }
  if (k === 'e' && !enTabla()) { e.preventDefault(); const m = ['editar', 'dividir', 'leer']; ponerModo(m[(m.indexOf(document.body.dataset.modo) + 1) % 3]); }
}, true);
editor.desplazable.addEventListener('scroll', () => {
  if (document.body.dataset.modo !== 'dividir' || !$('editor').matches(':hover, :focus-within')) return;
  const a = editor.desplazable, b = $('vista');
  b.scrollTop = a.scrollTop / Math.max(1, a.scrollHeight - a.clientHeight) * (b.scrollHeight - b.clientHeight);
});

// --- cambios hechos por otros programas ---
let sincronizando = false;
async function sincronizar() {
  if (document.hidden || sincronizando || (enTabla() && tabla.editando())) return; // no cambiar la tabla bajo los dedos
  sincronizando = true;
  try {
    const { rev, sincronia } = await api('GET', '/api/revision');
    if (memorias.visible() && !$('memoria').open && !$('repos').open) await memorias.actualizar();
    if (sincronia) {
      $('pie').hidden = false;
      $('pie').replaceChildren(sincronia.texto, ...sincronia.avisos.map(a => el('p', {}, a)));
    }
    if (rev === arbol.rev) return;
    await cargarArbol();
    if (conexiones) await cargarGrafo();
    if (!nota || sucia || conflicto) return;
    await guardando;
    const r = await api('GET', `/api/nota?ruta=${q(nota.ruta)}`);
    if (sucia || r.ruta !== nota?.ruta) return;
    if (r.version !== nota.version) await mostrar(nota.ruta, { conservarVista: true });
    else { nota.entrantes = r.entrantes; pintarVista(); }
  } catch (e) {
    if (e.estado === 404 || e.estado === 403) { cerrar(); avisar(e.estado === 404 ? 'La nota abierta ya no existe.' : 'Ya no tienes acceso a la nota que estaba abierta.'); }
    else if (e.estado === 401) avisarError(e);
  } finally { sincronizando = false; }
}
(function repetir() { setTimeout(async () => { await sincronizar(); repetir(); }, arbol.enLinea ? 10_000 : 4000); })();
setTimeout(sincronizar, 800);

// --- historial (solo en línea) ---
const ACCIONES = {
  previa: 'Como estaba antes', crear: 'Creó la nota', editar: 'Editó', enlaces: 'Se corrigieron enlaces al mover otra nota', restaurar: 'Restauró una versión',
  borrar: 'Borró la nota', mover: 'Movió la nota',
};
const fecha = iso => new Date(iso).toLocaleString('es-CL', { dateStyle: 'medium', timeStyle: 'short' });
const quien = a => (!a ? 'Sin registro de quién' : a.startsWith('claude:') ? (a.includes('@') ? `Claude, de ${a.slice(7) === arbol.yo.correo ? 'tu cuenta' : a.slice(7)}` : `Claude, desde ${a.slice(7) || 'un computador'}`) : a.startsWith('equipo:') ? `Desde el computador ${a.slice(7)}`.trim() : a === arbol.yo.correo ? 'Tú' : a);
let elegidaV = null, turnoV = 0; // { ruta, vigente, id, texto, anterior }

async function abrirHistorial(ruta) {
  if (nota?.ruta === ruta && !await guardarTodo()) return;
  const { versiones } = await api('GET', `/api/historial?ruta=${q(ruta)}`);
  const vigente = nota?.ruta === ruta ? nota.version : null;
  elegidaV = null; turnoV++;
  $('historial-titulo').textContent = `Historial de ${sinMd(ruta).replaceAll('/', ' / ')}`;
  $('historial-error').textContent = '';
  $('restaurar').hidden = $('historial-completo').hidden = true;
  $('diferencias').replaceChildren();
  $('versiones').replaceChildren(...(versiones.length ? versiones.map(v => {
    const datos = [ACCIONES[v.accion] + (v.detalle ? ` desde ${sinMd(v.detalle).replaceAll('/', ' / ')}` : ''), el('small', {}, quien(v.autor)), el('small', {}, fecha(v.hasta))];
    return v.conTexto ? el('button', { className: 'fila', onclick: e => elegirVersion(ruta, vigente, v.id, e.currentTarget) }, ...datos) : el('div', { className: 'suceso' }, ...datos);
  }) : [el('p', { className: 'nada' }, 'Todavía no hay cambios registrados. El historial empieza con la próxima edición.')]));
  if (!$('historial').open) $('historial').showModal();
  $('versiones').scrollTop = 0;
  $('versiones').querySelector('button')?.click();
}
async function elegirVersion(ruta, vigente, id, boton) {
  const mio = ++turnoV;
  for (const b of $('versiones').querySelectorAll('button')) { b.classList.toggle('actual', b === boton); b.setAttribute('aria-pressed', b === boton); }
  $('historial-error').textContent = '';
  try {
    const v = await api('GET', `/api/version?ruta=${q(ruta)}&id=${id}`);
    if (mio !== turnoV) return;
    elegidaV = { ...v, ruta, vigente };
    $('historial-completo').hidden = false;
    // La primera de la lista ya es la vigente, salvo que la nota esté borrada.
    $('restaurar').hidden = !!vigente && boton === $('versiones').querySelector('button');
    pintarVersion();
  } catch (e) { if (mio === turnoV) $('historial-error').textContent = e.message; }
}
function pintarVersion() {
  const { texto, anterior } = elegidaV;
  const difs = comparar(anterior ?? '', texto);
  const lineas = $('ver-completa').checked ? difs.filter(d => d.tipo !== '-').map(d => ({ ...d, tipo: '=' })) : anterior === null ? difs : resumir(difs);
  const sinCambios = !$('ver-completa').checked && !difs.some(d => d.tipo !== '=');
  $('diferencias').replaceChildren(...(!texto && !anterior ? [el('div', { className: 'nada' }, 'La nota estaba vacía')]
    : sinCambios ? [el('div', { className: 'nada' }, 'El texto es igual al de la versión anterior')]
    : lineas.map(d => (d.tipo === '…' ? el('div', { className: 'salto' }, `… ${d.lineas} ${d.lineas === 1 ? 'línea igual' : 'líneas iguales'}`)
      : el('div', { className: { '+': 'mas', '-': 'menos', '=': '' }[d.tipo] }, `${d.tipo === '=' ? ' ' : d.tipo} ${d.texto}`)))));
  $('diferencias').scrollTop = 0;
}
$('ver-completa').addEventListener('change', () => { if (elegidaV) pintarVersion(); });
$('ver-historial').onclick = intentar(() => nota && abrirHistorial(nota.ruta));
$('historial-cerrar').onclick = () => $('historial').close();
$('restaurar').onclick = async () => {
  const { ruta, id, vigente } = elegidaV;
  $('restaurar').disabled = true;
  try {
    await api('POST', '/api/restaurar', { ruta, id, version: vigente });
    $('historial').close();
    await intentar(async () => { await cargarArbol(); if (nota?.ruta === ruta) await mostrar(ruta); else await abrir(ruta); })();
    estado('Versión restaurada');
  } catch (e) { $('historial-error').textContent = e.message; }
  finally { $('restaurar').disabled = false; }
};
async function abrirBorradas() {
  const lista = await api('GET', '/api/borradas');
  elegidaV = null; turnoV++;
  $('historial-titulo').textContent = 'Notas borradas';
  $('historial-error').textContent = '';
  $('restaurar').hidden = $('historial-completo').hidden = true;
  $('versiones').replaceChildren(...lista.map(b => el('button', { className: 'fila', onclick: () => abrirHistorial(b.ruta).catch(e => { $('historial-error').textContent = e.message; }) },
    sinMd(b.ruta).replaceAll('/', ' / '), el('small', {}, quien(b.autor)), el('small', {}, fecha(b.hasta)))));
  $('diferencias').replaceChildren(el('div', { className: 'nada' }, lista.length ? 'Elige una nota para ver sus versiones y recuperarla.' : 'No hay notas borradas.'));
  $('historial').showModal();
}

// --- perfil y apariencia ---
function pintarPerfil() {
  const { yo } = arbol;
  if (!yo) return $('perfil-datos').replaceChildren(el('div', {}, el('strong', {}, 'Notas en este computador'), el('small', {}, arbol.ruta || '')));
  const inicial = yo.correo[0].toUpperCase();
  const roles = yo.general ? [ROLES.general] : proyectos().map(p => `${p}: ${ROLES[yo.administra.includes(p) ? 'admin' : 'editor']}`);
  $('perfil').textContent = inicial;
  $('perfil-datos').replaceChildren(el('div', { className: 'avatar', ariaHidden: 'true' }, inicial),
    el('div', {}, el('strong', {}, yo.correo), ...roles.map(r => el('small', {}, r))));
  $('perfil-acciones').hidden = false;
  $('ver-personas').hidden = !yo.general && !yo.administra.length;
}
function ponerTema(t) {
  if (t === 'dia' || t === 'noche') document.documentElement.dataset.tema = t;
  else { t = 'auto'; delete document.documentElement.dataset.tema; }
  for (const b of $('temas').children) b.setAttribute('aria-pressed', b.dataset.tema === t);
  repintarTema();
  memoria.guardar('tema', t);
}
const repintarTema = () => { grafo.repintar(); cercanas.repintar(); if ($('vista').querySelector('.diagrama')) pintarVista(); };
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', repintarTema);
$('temas').addEventListener('click', e => { if (e.target.dataset.tema) ponerTema(e.target.dataset.tema); });
$('ver-personas').onclick = () => { $('perfil-menu').hidePopover(); abrirPersonas(); };
$('ver-llaves').onclick = () => { $('perfil-menu').hidePopover(); abrirLlaves(); };
$('salir').onclick = () => { $('perfil-menu').hidePopover(); intentar(salir)(); };

// --- llaves para conectar Claude (solo en línea) ---
let llaveNueva = null;
async function cambiarLlaves(f) {
  $('llaves-error').textContent = '';
  try {
    await f?.();
    const lista = await api('GET', '/api/llaves');
    $('llaves-lista').replaceChildren(...(lista.length ? lista.map(t => el('div', { className: 'persona' }, el('div', {},
      el('div', {}, el('strong', {}, t.nombre), el('div', { className: 'nada' }, `Creada: ${fecha(t.creado)} · ${t.usado ? `Último uso: ${fecha(t.usado)}` : 'Todavía no se usa'}`)),
      el('button', { ariaLabel: `Anular ${t.nombre}`, onclick: () => cambiarLlaves(async () => { await api('POST', '/api/anular-llave', { id: t.id }); mostrarLlave(null); }) }, 'Anular')))) : [el('p', { className: 'nada' }, 'No tienes computadores conectados')]));
    return true;
  } catch (e) { $('llaves-error').textContent = e.message; return false; }
}
function mostrarLlave(token) {
  llaveNueva = token && `${location.origin}/#${token}`;
  $('llave-nueva').hidden = !token;
  $('llave-copiar').textContent = 'Copiar llave';
}
function abrirLlaves() { mostrarLlave(null); $('llaves').showModal(); cambiarLlaves(); }
$('llaves-form').addEventListener('submit', async e => {
  e.preventDefault();
  if (await cambiarLlaves(async () => mostrarLlave((await api('POST', '/api/llaves', { nombre: $('llave-nombre').value })).token))) $('llave-nombre').value = '';
});
$('llave-copiar').onclick = async () => {
  try { await navigator.clipboard.writeText(llaveNueva); $('llave-copiar').textContent = 'Copiada'; }
  catch { $('llaves-error').textContent = 'El navegador no dejó copiar. Permite el acceso al portapapeles e inténtalo de nuevo.'; }
};
$('llaves-cerrar').onclick = () => $('llaves').close();
$('llaves').addEventListener('close', () => mostrarLlave(null));

// --- personas y sesión (solo en línea) ---
async function salir() {
  if (!await guardarTodo()) return;
  await api('POST', '/api/salir', {});
  location.replace('/');
}
const ROLES = { general: 'Administrador general', admin: 'Administrador del proyecto', editor: 'Editor' };
// Hace un cambio de permisos y vuelve a pintar la lista; los errores se muestran en el mismo diálogo.
async function cambiarPersonas(ruta, datos) {
  $('personas-error').textContent = '';
  try {
    if (ruta) await api('POST', ruta, datos);
    pintarPersonas(await api('GET', '/api/personas'));
    return true;
  } catch (e) { $('personas-error').textContent = e.message; return false; }
}
function pintarPersonas({ personas, proyectos: suyos }) {
  const { general } = arbol.yo;
  const roles = general ? ['editor', 'admin', 'general'] : ['editor'];
  if ($('persona-rol').options.length !== roles.length) $('persona-rol').replaceChildren(...roles.map(r => el('option', { value: r }, ROLES[r])));
  const elegido = $('persona-proyecto').value || proyecto;
  $('persona-proyecto').replaceChildren(...suyos.map(p => el('option', { value: p }, p)));
  if (suyos.includes(elegido)) $('persona-proyecto').value = elegido;
  $('personas-lista').replaceChildren(...(personas.length ? personas.map(p => el('div', { className: 'persona' },
    el('div', {}, el('strong', {}, p.correo),
      p.fijo || p.correo === arbol.yo.correo ? null : general ? el('button', { onclick: () => cambiarPersonas('/api/quitar-persona', { correo: p.correo }) }, 'Quitar todo el acceso') : null),
    p.general ? el('div', { className: 'permiso' }, el('span', {}, `${ROLES.general}${p.fijo ? ' (fijo)' : ''}`),
      p.fijo || p.correo === arbol.yo.correo ? null : el('button', { onclick: () => cambiarPersonas('/api/general', { correo: p.correo, general: false }) }, 'Quitar')) : null,
    ...p.permisos.map(x => el('div', { className: 'permiso' }, el('span', {}, `${x.proyecto}: ${ROLES[x.rol]}${x.existe ? '' : ' (el proyecto ya no existe)'}`),
      x.puedeQuitar ? el('button', { ariaLabel: `Quitar a ${p.correo} de ${x.proyecto}`, onclick: () => cambiarPersonas('/api/permiso', { correo: p.correo, proyecto: x.proyecto, rol: null }) }, 'Quitar') : null)),
  )) : [el('p', { className: 'nada' }, 'Todavía no hay nadie más')]));
  alternarDonde();
}
const alternarDonde = () => { $('persona-donde').hidden = $('persona-rol').value === 'general'; };
$('persona-rol').addEventListener('change', alternarDonde);
function abrirPersonas() {
  $('personas-ayuda').textContent = arbol.yo.general
    ? 'Los cambios tienen efecto de inmediato. La app no envía invitaciones: comparte tú la dirección.'
    : 'Puedes agregar y quitar editores en los proyectos que administras. Comparte tú la dirección de la app.';
  $('personas').showModal();
  cambiarPersonas();
}
$('personas-form').addEventListener('submit', async e => {
  e.preventDefault();
  const correo = $('persona-correo').value.trim(), rol = $('persona-rol').value;
  const ok = rol === 'general' ? await cambiarPersonas('/api/general', { correo, general: true })
    : await cambiarPersonas('/api/permiso', { correo, rol, proyecto: $('persona-proyecto').value });
  if (ok) $('persona-correo').value = '';
});
$('personas-cerrar').onclick = () => $('personas').close();

// --- inicio ---
document.body.classList.add('sin-nota');
pintarCabecera();
ponerModo(memoria.leer('modo', 'dividir'));
ponerTema(memoria.leer('tema', 'auto'));
await intentar(async () => {
  await cargarArbol();
  const existe = r => arbol.notas.some(n => n.ruta === r);
  const inicial = [memoria.leer('ultima'), proyecto && `${proyecto}/Inicio.md`, 'Inicio.md', 'INICIO.md', 'README.md'].find(r => r && existe(r));
  if (rutaDeHash()) await irAlHash(); else if (inicial) abrir(inicial);
})();
