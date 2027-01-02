// Enlaces, etiquetas y texto de las notas. Sin dependencias de Node: lo usan el servidor y la interfaz web.
// Las rutas son siempre relativas a la carpeta de notas y con "/".

export const nombreDe = r => r.slice(r.lastIndexOf('/') + 1);
export const carpetaDe = r => (r.includes('/') ? r.slice(0, r.lastIndexOf('/')) : '');
// Un proyecto es una carpeta de primer nivel; '' son las notas sueltas en la raíz.
export const proyectoDe = r => (r.includes('/') ? r.slice(0, r.indexOf('/')) : '');
export const sinMd = r => r.replace(/\.md$/i, '');
// Los archivos que maneja la app: notas en markdown y tablas CSV. Las dos tienen historial, permisos y buscador.
export const esNota = r => /\.(md|csv)$/i.test(r);
export const esCsv = r => /\.csv$/i.test(r);
const extensionDe = r => (esCsv(r) ? '.csv' : '.md');
export const sinExtension = r => r.replace(/\.(md|csv)$/i, '');
// Al renombrar, el archivo sigue siendo del mismo tipo aunque se escriba el nombre sin extensión.
export const conExtension = (desde, hacia) => ((hacia ?? '').toLowerCase().endsWith(extensionDe(desde)) ? hacia : `${hacia ?? ''}${extensionDe(desde)}`);
export const conSufijo = (r, sufijo) => `${sinExtension(r)} ${sufijo}${extensionDe(r)}`;
// Un nombre que sirve en todos los sistemas y dentro de [[ ]], para los archivos que llegan de afuera.
export const nombreArchivo = n => `${sinExtension(n.normalize('NFC')).replace(/[:*?"<>|#^[\]\\/\x00-\x1f]/g, '-').replace(/^[ .]+|[ .]+$/g, '').slice(0, 190) || 'Sin nombre'}${extensionDe(n)}`;
export const unir = (carpeta, nombre) => (carpeta ? `${carpeta}/${nombre}` : nombre);

// Para comparar rutas: macOS puede entregar los nombres con tildes descompuestas.
const clave = s => s.normalize('NFC').toLowerCase();

// Texto sin tildes ni mayúsculas y del mismo largo que su forma NFC, para que las posiciones coincidan.
export const plano = s => Array.from(s.normalize('NFC'), c => {
  const p = c.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return p.length === c.length ? p : c;
}).join('');

const espacios = s => s.replace(/[^\n]/g, ' ');

// Reemplaza el código por espacios, sin mover las posiciones: lo que hay dentro no es enlace ni etiqueta.
export function enmascararCodigo(md) {
  let cerco = null;
  const lineas = md.split('\n').map(l => {
    const m = /^\s*(?:>\s*)*(`{3,}|~{3,})(.*)$/.exec(l);
    if (cerco) {
      if (m && m[1][0] === cerco[0] && m[1].length >= cerco.length && !m[2].trim()) cerco = null;
      return espacios(l);
    }
    if (m && !(m[1][0] === '`' && m[2].includes('`'))) { cerco = m[1]; return espacios(l); }
    return l;
  });
  return lineas.join('\n').replace(/(?<!`)(`+)(?!`)([^\n]*?[^`\n])\1(?!`)/g, espacios);
}

export function separarFrontmatter(md) {
  const m = /^---[ \t]*\r?\n([\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(md);
  return m ? { datos: m[1] || '', largo: m[0].length } : { datos: '', largo: 0 };
}

const decodificar = s => { try { return decodeURIComponent(s); } catch { return s; } };

// Enlaces a otras notas o archivos: [[Nota#Sección|alias]] y [texto](ruta/relativa.md). Omite las URL externas.
// `inicio` y `fin` delimitan solo el destino, para poder reescribirlo sin tocar el ancla ni el alias.
export function extraerEnlaces(md) {
  const texto = enmascararCodigo(md);
  const enlaces = [];
  for (const m of texto.matchAll(/\[\[([^[\]|#\n]*?)(#[^[\]|\n]*?)?(\\?\|[^[\]\n]*)?\]\]/g)) {
    if (!m[1].trim()) continue; // [[#Sección]] apunta a la misma nota
    const inicio = m.index + 2;
    enlaces.push({ tipo: 'wiki', destino: m[1].trim(), inicio, fin: inicio + m[1].length });
  }
  for (const m of texto.matchAll(/\]\(\s*(<[^<>\n]+>|(?:[^\s()<>]|\([^\s()]*\))+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g)) {
    const angulos = m[1][0] === '<';
    const url = angulos ? m[1].slice(1, -1) : m[1];
    if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(url)) continue;
    const camino = url.split('#')[0];
    const inicio = m.index + m[0].indexOf(m[1]) + (angulos ? 1 : 0);
    enlaces.push({ tipo: 'md', destino: decodificar(camino), inicio, fin: inicio + camino.length });
  }
  return enlaces.sort((a, b) => a.inicio - b.inicio);
}

const ETIQUETA = /(?<=^|\s)#([\p{L}\p{N}_/-]+)/gmu;
// Parte un texto en trozos, para mostrar sus etiquetas como tales. "#123" no es una etiqueta.
export function partirEtiquetas(texto) {
  const r = [];
  let i = 0;
  for (const m of texto.matchAll(ETIQUETA)) {
    if (!/[^\d]/.test(m[1])) continue;
    if (m.index > i) r.push({ texto: texto.slice(i, m.index) });
    r.push({ etiqueta: m[1] });
    i = m.index + m[0].length;
  }
  if (i < texto.length) r.push({ texto: texto.slice(i) });
  return r;
}

// Etiquetas del cuerpo (#tema/subtema) y del frontmatter (tags: [a, b], tags: a, b o una lista).
export function extraerEtiquetas(md) {
  const { datos, largo } = separarFrontmatter(md);
  const vistas = new Map();
  const agregar = t => {
    const e = t.trim().replace(/^["']|["']$/g, '').replace(/^#/, '');
    if (/^[\p{L}\p{N}_/-]+$/u.test(e) && /[^\d]/.test(e) && !vistas.has(plano(e))) vistas.set(plano(e), e);
  };
  const m = /^(?:tags|etiquetas):[ \t]*(.*)((?:\r?\n[ \t]*-[ \t]+.*)*)/im.exec(datos);
  if (m) {
    m[1].replace(/^\[|\]\s*$/g, '').split(/[,\s]+/).forEach(agregar);
    m[2].split('\n').forEach(l => agregar(l.replace(/^\s*-\s+/, '')));
  }
  for (const x of enmascararCodigo(md.slice(largo)).matchAll(ETIQUETA)) agregar(x[1]);
  return [...vistas.values()];
}

// En una tabla, "#1" o "[[" son datos.
export const enlacesDe = (ruta, texto) => (esCsv(ruta) ? [] : extraerEnlaces(texto));
export const etiquetasDe = (ruta, texto) => (esCsv(ruta) ? [] : extraerEtiquetas(texto));

// Une una carpeta con una ruta relativa ("../x"). Devuelve null si se sale de la carpeta de notas.
function relativaA(carpeta, ruta) {
  const partes = ruta.startsWith('/') ? [] : carpeta.split('/').filter(Boolean);
  for (const p of ruta.split('/')) {
    if (!p || p === '.') continue;
    if (p === '..') { if (!partes.length) return null; partes.pop(); } else partes.push(p);
  }
  return partes.join('/');
}

// Resuelve enlaces contra el conjunto de archivos de la carpeta de notas.
export class Indice {
  constructor(rutas) {
    this.porRuta = new Map();
    this.porNombre = new Map();
    for (const r of rutas) {
      this.porRuta.set(clave(r), r);
      const n = clave(nombreDe(r));
      if (!this.porNombre.has(n)) this.porNombre.set(n, []);
      this.porNombre.get(n).push(r);
    }
  }

  resolver({ tipo, destino }, desde) {
    return tipo === 'md' ? this.resolverMd(destino, desde) : this.resolverWiki(destino, desde);
  }

  // [[carpeta/Nota]]: ruta exacta desde la raíz, si existe. [[Nota]] (o el final de una ruta): primero la misma carpeta,
  // después el mismo proyecto y después la ruta más corta. [[/Nota]] es siempre desde la raíz.
  resolverWiki(destino, desde) {
    const relativo = /^\.\.?\//.test(destino);
    const d = relativaA(relativo ? carpetaDe(desde) : '', destino);
    if (!d) return null;
    for (const c of [`${d}.md`, d]) {
      const exacta = this.porRuta.get(clave(c));
      const desdeRaiz = relativo || destino.startsWith('/');
      if (exacta && (desdeRaiz || c.includes('/'))) return exacta;
      if (desdeRaiz) continue;
      const fin = `/${clave(c)}`;
      const lista = (this.porNombre.get(clave(nombreDe(c))) || []).filter(r => `/${clave(r)}`.endsWith(fin));
      if (lista.length) {
        const lejos = r => (carpetaDe(r) === carpetaDe(desde) ? 0 : proyectoDe(r) === proyectoDe(desde) ? 1 : 100) + r.split('/').length / 100;
        return lista.sort((a, b) => lejos(a) - lejos(b) || a.localeCompare(b))[0];
      }
    }
    return null;
  }

  resolverMd(destino, desde) {
    const d = relativaA(carpetaDe(desde), destino);
    return d ? this.porRuta.get(clave(d)) ?? this.porRuta.get(clave(`${d}.md`)) ?? null : null;
  }

  // Forma más corta de escribir, en la nota `desde`, un enlace que llegue a `ruta`.
  // Con `completa`, no lo acorta al nombre.
  textoWiki(ruta, desde, completa = false) {
    const formas = [...(completa ? [] : [nombreDe(ruta)]), ruta, `/${ruta}`].map(sinMd);
    return formas.find(f => this.resolverWiki(f, desde) === ruta) ?? `/${ruta}`;
  }
}

// Los enlaces entre notas, para el grafo. notas: [{ ruta, enlaces }].
// → { enlaces: [{ desde, hacia }], faltan: [{ desde, destino }] }; cada par una sola vez, sin importar la dirección.
export function grafoDe(notas, indice) {
  const pares = new Map(), faltan = new Map();
  for (const n of notas) for (const e of n.enlaces) {
    const hacia = indice.resolver(e, n.ruta);
    if (hacia === n.ruta || (hacia && !esNota(hacia))) continue;
    if (hacia) {
      const k = [n.ruta, hacia].sort().join('\n');
      if (!pares.has(k)) pares.set(k, { desde: n.ruta, hacia });
    } else if (e.tipo === 'wiki' && !/\.(?!md$)[a-z0-9]{2,5}$/i.test(e.destino)) { // una imagen que falta no es una nota por crear
      const k = `${n.ruta}\n${plano(e.destino)}`;
      if (!faltan.has(k)) faltan.set(k, { desde: n.ruta, destino: sinMd(e.destino) });
    }
  }
  return { enlaces: [...pares.values()], faltan: [...faltan.values()] };
}

function textoMd(ruta, desde, conExtension) {
  const a = carpetaDe(desde).split('/').filter(Boolean), b = ruta.split('/');
  while (a.length && b.length > 1 && a[0] === b[0]) { a.shift(); b.shift(); }
  const r = [...a.map(() => '..'), ...b].join('/');
  return encodeURI(conExtension ? r : sinMd(r)).replace(/[()#?]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

// Ajusta los enlaces de una nota después de mover archivos: cada uno debe seguir llegando al mismo destino.
// Si la nota se mueve, los [enlaces](relativos) a archivos que no están en el índice (las imágenes, en la app en línea)
// siguen apuntando al mismo lugar.
// `nueva(ruta)` traduce una ruta antigua a la actual. Los que ya funcionan quedan como estaban.
export function reescribirEnlaces(md, desde, antes, despues, nueva) {
  let salida = '', pos = 0;
  for (const e of enlacesDe(desde, md)) {
    const destino = antes.resolver(e, desde), origen = nueva(desde);
    if (!destino) {
      const fijo = e.tipo === 'md' && !e.destino.startsWith('/') && carpetaDe(origen) !== carpetaDe(desde) && relativaA(carpetaDe(desde), e.destino);
      if (!fijo) continue;
      salida += md.slice(pos, e.inicio) + textoMd(fijo, origen, true);
      pos = e.fin;
      continue;
    }
    const esperado = nueva(destino);
    if (despues.resolver(e, origen) === esperado) continue;
    salida += md.slice(pos, e.inicio) + (e.tipo === 'wiki' ? despues.textoWiki(esperado, origen, e.destino.includes('/')) : textoMd(esperado, origen, esNota(e.destino) || !esNota(esperado)));
    pos = e.fin;
  }
  return salida + md.slice(pos);
}
