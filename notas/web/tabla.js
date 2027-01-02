// Vista de un CSV como tabla editable. Dibuja solo las filas que se ven, así que aguanta miles.
import { analizar, columnasDe, escribirCsv } from './csv.js';
import { plano } from './enlaces.js';

const ALTO = 30, MARGEN = 12, MAX_DESHACER = 100;
const VACIA = 'Columna 1,Columna 2,Columna 3\n,,\n';
const esNumero = v => /^\s*[-+]?[$€]?\s*\d[\d.,\s]*%?\s*$/.test(v);

export function crearTabla({ $, el, alCambiar, avisar }) {
  const marco = $('tabla-marco'), tabla = $('tabla-rejilla');
  let t = analizar(''), columnas = 0, nombre = '', vistas = []; // vistas: índices de las filas a la vista; la 0 son los títulos
  let sel = { f: 0, c: 0 }, edicion = null, rango = [0, 0], numericas = [];
  let pasado = [], futuro = [];

  const valor = (f, c) => t.filas[f]?.celdas[c] ?? '';
  const foto = () => ({ filas: t.filas.slice(), sel: { ...sel } });
  function recordar() { pasado.push(foto()); if (pasado.length > MAX_DESHACER) pasado.shift(); futuro = []; }
  function poner(f, c, v) {
    const celdas = t.filas[f].celdas.slice();
    while (celdas.length <= c) celdas.push('');
    celdas[c] = v;
    t.filas[f] = { celdas };
  }

  function medir() {
    columnas = columnasDe(t.filas);
    const muestra = t.filas.slice(0, 200);
    numericas = Array.from({ length: columnas }, (_, c) => { const v = muestra.slice(1).map(f => f.celdas[c]).filter(Boolean); return v.length > 0 && v.every(esNumero); });
    const anchos = Array.from({ length: columnas }, (_, c) => Math.min(340, Math.max(80, 24 + 7.6 * muestra.reduce((n, f) => Math.max(n, (f.celdas[c] ?? '').length), 0))));
    $('tabla-columnas').replaceChildren(...[52, ...anchos].map(a => { const c = el('col'); c.style.width = `${a}px`; return c; }));
    tabla.style.width = `${anchos.reduce((a, b) => a + b, 52)}px`;
    tabla.setAttribute('aria-rowcount', t.filas.length);
    tabla.setAttribute('aria-colcount', columnas);
  }
  function filtrar() {
    const palabras = plano($('tabla-filtro').value).split(/\s+/).filter(Boolean);
    vistas = [];
    for (let i = 1; i < t.filas.length; i++) {
      if (palabras.length) { const p = plano(t.filas[i].celdas.join('\n')); if (!palabras.every(x => p.includes(x))) continue; }
      vistas.push(i);
    }
  }
  const contar = (n, uno, varios) => `${n.toLocaleString('es-CL')} ${n === 1 ? uno : varios}`;

  function celda(f, c) {
    const v = valor(f, c), e = el(f ? 'td' : 'th', { id: `c${f}-${c}`, title: v.length > 30 ? v : '', className: numericas[c] ? 'numero' : '' }, v);
    if (!f) e.scope = 'col';
    e.dataset.f = f; e.dataset.c = c;
    e.setAttribute('role', f ? 'gridcell' : 'columnheader');
    if (sel.f === f && sel.c === c) { e.classList.add('elegida'); e.setAttribute('aria-selected', 'true'); }
    return e;
  }
  function fila(f) {
    const tr = el('tr', {}, el('th', { className: 'n', scope: 'row' }, f ? String(f) : ''), ...Array.from({ length: columnas }, (_, c) => celda(f, c)));
    tr.setAttribute('aria-rowindex', f + 1);
    return tr;
  }
  const relleno = n => { const tr = el('tr', { ariaHidden: 'true' }); tr.style.height = `${n * ALTO}px`; return tr; };
  function pintar() {
    if (edicion) terminar(true, false);
    const ini = Math.max(0, Math.floor(marco.scrollTop / ALTO) - MARGEN), fin = Math.min(vistas.length, ini + Math.ceil((marco.clientHeight || 600) / ALTO) + 2 * MARGEN);
    rango = [ini, fin];
    $('tabla-titulos').replaceChildren(fila(0));
    $('tabla-cuerpo').replaceChildren(relleno(ini), ...vistas.slice(ini, fin).map(fila), relleno(vistas.length - fin));
    tabla.setAttribute('aria-activedescendant', `c${sel.f}-${sel.c}`);
    const total = t.filas.length - 1;
    $('tabla-cuenta').textContent = `${vistas.length < total ? `${vistas.length.toLocaleString('es-CL')} de ` : ''}${contar(total, 'fila', 'filas')}, ${contar(columnas, 'columna', 'columnas')}`;
    $('tabla-quitar-fila').disabled = !sel.f;
    $('tabla-quitar-columna').disabled = columnas < 2;
    $('tabla-deshacer').disabled = !pasado.length;
  }
  const rehacerVista = () => { medir(); filtrar(); ajustar(); pintar(); };
  function ajustar() { // la celda elegida siempre existe y está a la vista del filtro
    if (sel.f && !vistas.includes(sel.f)) sel.f = vistas[0] ?? 0;
    sel.c = Math.max(0, Math.min(sel.c, columnas - 1));
  }

  function elegir(f, c) {
    if (edicion) terminar(true, false);
    sel = { f, c };
    if (f) { // sube o baja lo justo para que se vea, sin que la tapen los títulos
      const y = vistas.indexOf(f) * ALTO, alto = marco.clientHeight - ALTO;
      if (y < marco.scrollTop) marco.scrollTop = y;
      else if (y + ALTO > marco.scrollTop + alto) marco.scrollTop = y + ALTO - alto;
    }
    pintar();
    const e = $(`c${f}-${c}`);
    if (!e) return;
    const izq = e.offsetLeft - 52, der = e.offsetLeft + e.offsetWidth;
    if (izq < marco.scrollLeft) marco.scrollLeft = izq;
    else if (der > marco.scrollLeft + marco.clientWidth) marco.scrollLeft = der - marco.clientWidth;
  }
  function mover(df, dc) {
    const orden = [0, ...vistas], i = Math.max(0, Math.min(orden.length - 1, orden.indexOf(sel.f) + df));
    elegir(orden[i], Math.max(0, Math.min(columnas - 1, sel.c + dc)));
  }
  function avanzar(paso) { // Tab: sigue en la fila próxima al llegar al borde
    const orden = [0, ...vistas];
    let i = orden.indexOf(sel.f), c = sel.c + paso;
    if (c < 0) { i--; c = columnas - 1; } else if (c >= columnas) { i++; c = 0; }
    if (i < 0 || i >= orden.length) return false;
    elegir(orden[i], c);
    return true;
  }

  // --- editar una celda: cada tecla queda en la tabla, así que el guardado automático nunca pierde lo que se escribe ---
  function editar(inicial) {
    if (edicion) return;
    const { f, c } = sel, e = $(`c${f}-${c}`);
    if (!e) return;
    const caja = el('textarea', { value: inicial ?? valor(f, c), rows: 1, spellcheck: false, ariaLabel: `${valor(0, c) || `Columna ${c + 1}`}, ${f ? `fila ${f}` : 'título'}` });
    edicion = { f, c, caja, previa: t.filas[f], anotada: false };
    const crecer = () => { caja.style.height = '0'; caja.style.height = `${Math.min(220, caja.scrollHeight + 2)}px`; };
    const cambiar = () => {
      if (!edicion.anotada) { recordar(); edicion.anotada = true; }
      poner(f, c, caja.value);
      alCambiar();
    };
    caja.addEventListener('input', () => { cambiar(); crecer(); });
    caja.addEventListener('blur', () => { if (edicion?.caja === caja) terminar(true); });
    caja.addEventListener('keydown', ev => {
      if (ev.isComposing) return;
      ev.stopPropagation();
      if (ev.key === 'Escape') { ev.preventDefault(); terminar(false); tabla.focus({ preventScroll: true }); }
      else if (ev.key === 'Enter' && (ev.altKey || ev.shiftKey)) { ev.preventDefault(); caja.setRangeText('\n', caja.selectionStart, caja.selectionEnd, 'end'); cambiar(); crecer(); }
      else if (ev.key === 'Enter') { ev.preventDefault(); terminar(true); tabla.focus({ preventScroll: true }); mover(1, 0); }
      else if (ev.key === 'Tab') { ev.preventDefault(); terminar(true); tabla.focus({ preventScroll: true }); avanzar(ev.shiftKey ? -1 : 1); }
    });
    e.classList.add('editando');
    e.replaceChildren(caja);
    if (inicial !== undefined) cambiar();
    caja.focus({ preventScroll: true });
    caja.setSelectionRange(caja.value.length, caja.value.length);
    crecer();
  }
  function terminar(conservar, repintar = true) {
    const { f, previa, anotada } = edicion;
    edicion = null;
    if (!conservar && anotada) { t.filas[f] = previa; pasado.pop(); alCambiar(); }
    if (repintar) pintar();
  }

  function cambio(f) { // un cambio que se puede deshacer
    if (edicion) terminar(true, false);
    recordar();
    f();
    alCambiar();
  }
  function volver(de, a) {
    if (edicion) terminar(true, false);
    const x = de.pop();
    if (!x) return;
    a.push(foto());
    t.filas = x.filas; sel = x.sel;
    alCambiar();
    rehacerVista();
    elegir(sel.f, sel.c);
  }
  function agregarFila() {
    const f = sel.f || t.filas.length;
    cambio(() => t.filas.splice(sel.f ? f + 1 : f, 0, { celdas: Array(columnas).fill('') }));
    const nueva = sel.f ? f + 1 : f;
    $('tabla-filtro').value = ''; // vacía, no pasaría el filtro
    medir(); filtrar();
    elegir(nueva, 0);
    tabla.focus({ preventScroll: true });
  }
  function agregarColumna() {
    const c = sel.c + 1;
    cambio(() => {
      t.filas = t.filas.map((f, i) => {
        const celdas = f.celdas.slice();
        while (celdas.length < columnas) celdas.push('');
        celdas.splice(c, 0, i ? '' : `Columna ${columnas + 1}`);
        return { celdas };
      });
    });
    medir();
    elegir(0, c);
    editar();
  }
  function quitarFila() {
    if (!sel.f) return;
    const i = vistas.indexOf(sel.f);
    cambio(() => t.filas.splice(sel.f, 1));
    medir(); filtrar();
    elegir(vistas[Math.min(i, vistas.length - 1)] ?? 0, sel.c);
    tabla.focus({ preventScroll: true });
  }
  function quitarColumna() {
    if (columnas < 2) return;
    cambio(() => { t.filas = t.filas.map(f => ({ celdas: f.celdas.filter((_, c) => c !== sel.c) })); });
    rehacerVista();
    tabla.focus({ preventScroll: true });
  }
  // Lo copiado de Excel viene separado por tabulaciones; se pega desde la celda elegida y agrega las filas y columnas que falten.
  function pegar(texto) {
    const bloque = analizar(texto.replace(/\r\n/g, '\n'), '\t').filas.map(f => f.celdas);
    if (!bloque.length) return;
    cambio(() => {
      const orden = [0, ...vistas], i = orden.indexOf(sel.f);
      bloque.forEach((celdas, k) => {
        let f = orden[i + k];
        if (f === undefined) { f = t.filas.length; t.filas.push({ celdas: Array(columnas).fill('') }); }
        celdas.forEach((v, j) => poner(f, sel.c + j, v));
      });
    });
    medir();
    if (!$('tabla-filtro').value) filtrar(); // con un filtro puesto, lo pegado sigue a la vista
    pintar();
  }

  tabla.addEventListener('mousedown', e => {
    const d = e.target.closest('[data-f]');
    if (!d || e.target.tagName === 'TEXTAREA' || e.button) return;
    e.preventDefault();
    tabla.focus({ preventScroll: true });
    elegir(+d.dataset.f, +d.dataset.c);
  });
  tabla.addEventListener('dblclick', e => { if (e.target.tagName !== 'TEXTAREA' && e.target.closest('[data-f]')) editar(); });
  tabla.addEventListener('keydown', e => {
    if (edicion || e.isComposing) return;
    const k = e.key, pagina = Math.max(1, Math.floor(marco.clientHeight / ALTO) - 2);
    if (e.metaKey || e.ctrlKey) {
      if (k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? volver(futuro, pasado) : volver(pasado, futuro); }
      else if (k.toLowerCase() === 'y') { e.preventDefault(); volver(futuro, pasado); }
      else if (k === 'Home') { e.preventDefault(); elegir(vistas[0] ?? 0, 0); }
      else if (k === 'End') { e.preventDefault(); elegir(vistas.at(-1) ?? 0, columnas - 1); }
      return;
    }
    const pasos = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], PageUp: [-pagina, 0], PageDown: [pagina, 0], Home: [0, -columnas], End: [0, columnas] };
    if (pasos[k]) { e.preventDefault(); mover(...pasos[k]); }
    else if (k === 'Tab') { if (avanzar(e.shiftKey ? -1 : 1)) e.preventDefault(); }
    else if (k === 'Enter' || k === 'F2') { e.preventDefault(); editar(); }
    else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); if (valor(sel.f, sel.c)) { cambio(() => poner(sel.f, sel.c, '')); pintar(); } }
    else if (k.length === 1 && !e.altKey) { e.preventDefault(); editar(k); }
  });
  tabla.addEventListener('copy', e => { if (!edicion) { e.preventDefault(); e.clipboardData.setData('text/plain', valor(sel.f, sel.c)); } });
  tabla.addEventListener('paste', e => { if (!edicion) { e.preventDefault(); pegar(e.clipboardData.getData('text/plain')); } });
  marco.addEventListener('scroll', () => {
    const ini = Math.floor(marco.scrollTop / ALTO), fin = ini + Math.ceil(marco.clientHeight / ALTO);
    if ((ini < rango[0] && rango[0] > 0) || (fin > rango[1] && rango[1] < vistas.length)) pintar();
  });
  new ResizeObserver(() => { if (!edicion && marco.clientHeight) pintar(); }).observe(marco);
  let espera;
  $('tabla-filtro').addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(() => { if (edicion) terminar(true, false); marco.scrollTop = 0; filtrar(); ajustar(); pintar(); }, 120); });
  $('tabla-fila').onclick = agregarFila;
  $('tabla-columna').onclick = agregarColumna;
  $('tabla-quitar-fila').onclick = quitarFila;
  $('tabla-quitar-columna').onclick = quitarColumna;
  $('tabla-deshacer').onclick = () => { volver(pasado, futuro); tabla.focus({ preventScroll: true }); };
  $('tabla-descargar').onclick = () => {
    const texto = escribirCsv(t); // con la marca inicial, Excel reconoce las tildes
    const url = URL.createObjectURL(new Blob([texto.startsWith('\uFEFF') ? '' : '\uFEFF', texto], { type: 'text/csv;charset=utf-8' }));
    el('a', { href: url, download: nombre }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  return {
    // Con `conservar`, la misma tabla se actualizó por fuera: se mantienen el filtro, la celda y la posición.
    cargar(texto, { archivo, conservar = false }) {
      edicion = null;
      t = analizar(texto);
      if (!t.filas.length) t = { ...analizar(VACIA), prefijo: t.prefijo };
      nombre = archivo; pasado = []; futuro = [];
      const y = marco.scrollTop;
      if (!conservar) { $('tabla-filtro').value = ''; sel = { f: t.filas.length > 1 ? 1 : 0, c: 0 }; }
      rehacerVista();
      marco.scrollTop = conservar ? y : 0;
      if (!conservar) marco.scrollLeft = 0;
      pintar();
      if (t.roto) avisar('Este CSV tiene una comilla sin cerrar, así que algunas filas pueden verse juntas. Revísalo antes de editarlo.');
    },
    texto: () => escribirCsv(t),
    editando: () => !!edicion,
    enfocar: () => tabla.focus({ preventScroll: true }),
  };
}
