// Dibuja un modelo DBML ya interpretado como SVG, al estilo de dbdiagram.io: una tarjeta por tabla y líneas de columna a
// columna. Las tablas referenciadas quedan a la izquierda de las que las referencian. Sin dependencias.
const ALTO = 28, CABEZA = 34, PASILLO = 56, CARRIL = 10, SEPARACION = 30, MARGEN = 24;
const LETRA = 'system-ui, -apple-system, &quot;Segoe UI&quot;, sans-serif';
const TEMAS = {
  claro: { hoja: '#ffffff', borde: '#d5dbde', fila: '#e9edef', texto: '#24292c', suave: '#6b787e', linea: '#8696a0', llave: '#c98a00' },
  oscuro: { hoja: '#232b2f', borde: '#3d494e', fila: '#2f393d', texto: '#e4eaeb', suave: '#98a7ac', linea: '#7f9099', llave: '#e8b339' },
};
const AZUL = '#316896', ENUM = '#6b5b95';

const escapar = s => String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
  .replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const cortar = (s, n = 38) => { const l = Array.from(String(s).replace(/\s+/g, ' ')); return l.length > n ? `${l.slice(0, n - 1).join('')}…` : l.join(''); };
// Ancho aproximado de un texto: aquí no hay navegador que lo mida.
const medir = (s, px) => Array.from(s).reduce((n, c) => n + (/[ijlI.,:;'|!()[\] ft]/.test(c) ? 0.36 : /[mwMW@…]/.test(c) ? 0.9 : /[A-Z]/.test(c) ? 0.68 : c > '\u2e80' ? 1 : 0.58), 0) * px;
const nombreDe = t => (t.schemaName && t.schemaName !== 'public' ? `${t.schemaName}.${t.name ?? t.tableName}` : t.name ?? t.tableName);
const esColor = c => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c ?? '');
function tinta(color) { // blanco o casi negro, el que se lea mejor sobre el color
  const h = color.length === 4 ? [...color.slice(1)].map(c => c + c) : color.slice(1).match(/../g);
  const [r, g, b] = h.map(x => { const v = parseInt(x, 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#1d2326' : '#ffffff';
}
const muchos = e => e.relation.includes('*');
const signo = e => (muchos(e) ? '*' : /^0|\?/.test(e.relation) ? '0..1' : '1');

function tarjetas(db) {
  const foraneas = new Set();
  for (const { endpoints: [a, b] } of db.refs) {
    if (muchos(a) && muchos(b)) continue;
    const lado = muchos(a) ? a : b; // en las relaciones uno a uno, la foránea es la segunda
    for (const c of lado.fieldNames) foraneas.add(`${nombreDe(lado)}\n${c}`);
  }
  const lista = db.tables.map(t => {
    const nombre = nombreDe(t), clave = new Set(t.indexes.filter(i => i.pk).flatMap(i => i.columns.map(c => c.value)));
    return {
      id: nombre, titulo: cortar(nombre), color: esColor(t.headerColor) ? t.headerColor : AZUL,
      filas: t.fields.map(f => ({
        id: f.name, nombre: cortar(f.name), tipo: cortar(f.type.type_name, 28), pk: !!f.pk || clave.has(f.name), fk: foraneas.has(`${nombre}\n${f.name}`),
        marca: [f.unique && 'U', f.not_null && 'NN'].filter(Boolean).join(' '),
      })),
    };
  });
  for (const e of db.enums) {
    lista.push({ id: `enum\n${nombreDe(e)}`, titulo: cortar(nombreDe(e)), detalle: 'enum', color: ENUM, filas: e.values.map(v => ({ id: v.name, nombre: cortar(v.name), tipo: '', marca: '' })) });
  }
  for (const t of lista) {
    const deFila = f => 34 + medir(f.nombre, f.pk ? 14 : 13) + (f.tipo ? 24 + medir(f.tipo, 12) : 0) + (f.marca ? 8 + medir(f.marca, 10) : 0) + 14;
    t.w = Math.ceil(Math.max(170, 28 + medir(t.titulo, 15) + (t.detalle ? 44 : 0), ...t.filas.map(deFila)));
    t.h = CABEZA + t.filas.length * ALTO + 4;
  }
  return lista;
}

// Reparte las tablas enlazadas en columnas y devuelve por dónde pasa cada relación.
function ordenar(tablas, relaciones) {
  // Quién va antes: la referenciada. Los ciclos se cortan ignorando la relación que los cierra.
  const hijos = new Map(tablas.map(t => [t, []])), estado = new Map(), orden = [];
  for (const r of relaciones) if (r.a.t !== r.b.t) { const [p, h] = muchos(r.a.e) && !muchos(r.b.e) ? [r.b.t, r.a.t] : [r.a.t, r.b.t]; hijos.get(p).push(h); }
  const padres = new Map(tablas.map(t => [t, []]));
  const visitar = t => {
    estado.set(t, 1);
    for (const h of hijos.get(t)) {
      if (estado.get(h) === 1) continue;
      padres.get(h).push(t);
      if (!estado.has(h)) visitar(h);
    }
    estado.set(t, 2);
    orden.unshift(t);
  };
  for (const t of [...tablas].sort((x, y) => (hijos.get(y).length > 0) - (hijos.get(x).length > 0))) if (!estado.has(t)) visitar(t);

  const maximo = Math.max(3, Math.ceil(Math.sqrt(tablas.length) * 1.2)), capas = [];
  for (const t of orden) {
    let c = Math.max(-1, ...padres.get(t).map(p => p.capa)) + 1;
    while (capas[c]?.length >= maximo) c++; // una columna muy larga sigue en la próxima
    t.capa = c;
    for (let i = capas.length; i <= c; i++) capas.push([]);
    capas[c].push(t);
  }
  // Una tabla sin padres se acerca a la primera que la usa.
  for (const t of orden) if (!padres.get(t).length && hijos.get(t).length) {
    const c = Math.min(...hijos.get(t).map(h => h.capa)) - 1;
    if (c > t.capa && capas[c].length < maximo) { capas[t.capa].splice(capas[t.capa].indexOf(t), 1); t.capa = c; capas[c].push(t); }
  }

  // Las relaciones que saltan columnas reservan un paso en cada una, para no cruzar por encima de otra tabla.
  const vecinos = new Map(tablas.map(t => [t, []]));
  for (const r of relaciones) {
    if (r.a.t.capa === r.b.t.capa) { r.pasos = []; continue; }
    [r.izq, r.der] = r.a.t.capa < r.b.t.capa ? [r.a, r.b] : [r.b, r.a];
    r.pasos = [];
    let previo = r.izq.t;
    for (let c = r.izq.t.capa + 1; c <= r.der.t.capa; c++) {
      let n = r.der.t;
      if (c < n.capa) { n = { paso: true, w: 0, h: 6, capa: c }; capas[c].push(n); vecinos.set(n, []); r.pasos.push(n); }
      vecinos.get(previo).push(n); vecinos.get(n).push(previo);
      previo = n;
    }
  }
  const usadas = capas.filter(c => c.length);
  usadas.forEach((c, i) => c.forEach(n => { n.capa = i; }));

  const apilar = capa => { let y = 0; for (const n of capa) { n.y = y; y += n.h + SEPARACION; } const alto = y - SEPARACION; for (const n of capa) n.y -= alto / 2; };
  const centro = n => n.y + n.h / 2;
  const ideal = n => { const v = vecinos.get(n); return v.length ? v.reduce((s, m) => s + centro(m), 0) / v.length : centro(n); };
  usadas.forEach(apilar);
  for (let i = 0; i < 12; i++) for (const capa of i % 2 ? [...usadas].reverse() : usadas) {
    const meta = new Map(capa.map(n => [n, ideal(n)]));
    capa.sort((x, y) => meta.get(x) - meta.get(y));
    // Cada una lo más cerca posible de sus vecinas, sin encimarse: se baja lo necesario y se reparte el corrimiento.
    let y = -Infinity, corrido = 0;
    for (const n of capa) { n.y = Math.max(meta.get(n) - n.h / 2, y); y = n.y + n.h + SEPARACION; corrido += n.y - (meta.get(n) - n.h / 2); }
    for (const n of capa) n.y -= corrido / capa.length;
  }
  return usadas;
}

export function dibujarModelo(db, { oscuro = false } = {}) {
  const c = TEMAS[oscuro ? 'oscuro' : 'claro'], todas = tarjetas(db), porId = new Map(todas.map(t => [t.id, t]));
  const relaciones = db.refs.flatMap(ref => {
    const [a, b] = ref.endpoints.map(e => ({ e, t: porId.get(nombreDe(e)) }));
    return a.t && b.t ? [{ a, b, color: esColor(ref.color) ? ref.color : c.linea }] : [];
  });
  const enlazadas = new Set(relaciones.flatMap(r => [r.a.t, r.b.t]));
  const capas = ordenar(todas.filter(t => enlazadas.has(t)), relaciones);
  const altura = p => p.t.y + CABEZA + (Math.max(0, p.t.filas.findIndex(f => f.id === p.e.fieldNames[0])) + 0.5) * ALTO;

  // Tramos verticales en cada pasillo; los que salen del mismo punto comparten carril.
  const pasillos = capas.map(() => new Map());
  for (const r of relaciones) if (r.izq) {
    const ys = [altura(r.izq), ...r.pasos.map(n => n.y + n.h / 2), altura(r.der)];
    r.tramos = ys.slice(1).map((y2, i) => {
      const pasillo = pasillos[r.izq.t.capa + i], y1 = ys[i], k = `${y1}|${Math.sign(y2 - y1)}`;
      if (!pasillo.has(k)) pasillo.set(k, { y1, baja: y2 >= y1 });
      return { y1, y2, carril: pasillo.get(k) };
    });
  }
  const propias = new Map(); // relaciones de una tabla consigo misma: rodean por la derecha
  for (const r of relaciones) if (!r.izq) { const k = r.a.t.capa; propias.set(k, (propias.get(k) ?? 0) + 1); r.vuelta = propias.get(k); }
  let x = 0;
  capas.forEach((capa, i) => {
    const w = Math.max(...capa.map(n => n.w)), carriles = [...pasillos[i].values()], extra = (propias.get(i) ?? 0) * CARRIL;
    for (const n of capa) { n.x = x; n.w = w; }
    carriles.sort((p, q) => q.baja - p.baja || (p.baja ? q.y1 - p.y1 : p.y1 - q.y1)); // así se cruzan menos
    carriles.forEach((l, j) => { l.x = x + w + PASILLO / 2 + extra + j * CARRIL; });
    x += w + PASILLO + extra + Math.max(0, carriles.length - 1) * CARRIL;
  });

  // Debajo, en filas, las tablas sueltas y los enums.
  const puestas = capas.flat(), ancho = Math.max(x - PASILLO, 760);
  let [fx, fy, alto] = [0, puestas.length ? Math.max(...puestas.map(n => n.y + n.h)) + 44 : 0, 0];
  for (const t of todas.filter(n => !enlazadas.has(n))) {
    if (fx && fx + t.w > ancho) { fx = 0; fy += alto + SEPARACION; alto = 0; }
    t.x = fx; t.y = fy; fx += t.w + SEPARACION; alto = Math.max(alto, t.h);
  }

  const s = [], n = v => Math.round(v * 10) / 10;
  const lados = { x0: 0, y0: 0, x1: 0, y1: 0 };
  lados.x0 = Math.min(...todas.map(t => t.x)); lados.y0 = Math.min(...todas.map(t => t.y), ...relaciones.flatMap(r => r.tramos?.map(t => t.y2) ?? []));
  lados.x1 = Math.max(...todas.map(t => t.x + t.w), ...relaciones.map(r => (r.izq ? -Infinity : r.a.t.x + r.a.t.w + 18 + r.vuelta * CARRIL)));
  lados.y1 = Math.max(...todas.map(t => t.y + t.h), ...relaciones.flatMap(r => r.tramos?.map(t => t.y2) ?? []));
  const texto = (px, x0, y0, t, color, mas = '') => `<text x="${n(x0)}" y="${n(y0)}" font-size="${px}" fill="${color}"${mas}>${escapar(t)}</text>`;

  // Un codo con las esquinas redondeadas: horizontal, vertical, horizontal.
  const codo = (xm, y1, y2, giro = 1) => {
    const d = y2 - y1, r = Math.min(6, Math.abs(d) / 2), v = Math.sign(d);
    return Math.abs(d) < 0.5 ? '' : `H${n(xm - r)}Q${n(xm)} ${n(y1)} ${n(xm)} ${n(y1 + v * r)}V${n(y2 - v * r)}Q${n(xm)} ${n(y2)} ${n(xm + giro * r)} ${n(y2)}`;
  };
  const puntas = [];
  for (const r of relaciones) {
    const [p, q] = r.izq ? [r.izq, r.der] : [r.a, r.b], [y1, y2] = [altura(p), altura(q)], sale = p.t.x + p.t.w, llega = r.izq ? q.t.x : sale;
    const camino = r.izq ? r.tramos.map(t => codo(t.carril.x, t.y1, t.y2)).join('') : codo(sale + 18 + r.vuelta * CARRIL, y1, y2 === y1 ? y1 + ALTO / 3 : y2, -1);
    s.push(`<path d="M${n(sale)} ${n(y1)}${camino}H${n(llega)}" fill="none" stroke="${r.color}" stroke-width="1.6"/>`);
    puntas.push(texto(12, sale + 5, y1 - 5, signo(p.e), c.suave, ' font-weight="600"'),
      texto(12, r.izq ? llega - 5 : llega + 5, y2 - 5, signo(q.e), c.suave, ` font-weight="600"${r.izq ? ' text-anchor="end"' : ''}`));
  }
  for (const t of todas) {
    const { x: tx, y: ty, w, h } = t, tono = tinta(t.color), abajo = n(ty + h);
    s.push(`<rect x="${n(tx)}" y="${n(ty)}" width="${w}" height="${h}" rx="6" fill="${c.hoja}"/>`,
      `<path d="M${n(tx)} ${n(ty + CABEZA)}V${n(ty + 6)}a6 6 0 0 1 6 -6H${n(tx + w - 6)}a6 6 0 0 1 6 6V${n(ty + CABEZA)}Z" fill="${t.color}"/>`,
      texto(15, tx + 12, ty + 22, t.titulo, tono, ' font-weight="650"'));
    if (t.detalle) s.push(texto(11, tx + w - 12, ty + 21.5, t.detalle, tono, ' text-anchor="end" opacity=".8"'));
    t.filas.forEach((f, i) => {
      const y = ty + CABEZA + i * ALTO, base = y + 18.5;
      if (i) s.push(`<path d="M${n(tx)} ${n(y)}h${w}" stroke="${c.fila}"/>`);
      // Llave para la clave primaria; eslabón (dos aros) para la foránea.
      if (f.pk) s.push(`<g transform="translate(${n(tx + 11)} ${n(y + 14)})" fill="none" stroke="${c.llave}" stroke-width="1.7"><circle cx="3.2" cy="0" r="3.2"/><path d="M6.4 0H14M11.4 0v3.4M14 0v3"/></g>`);
      else if (f.fk) s.push(`<g transform="translate(${n(tx + 11)} ${n(y + 14)})" fill="none" stroke="${c.suave}" stroke-width="1.4"><rect x="0" y="-2.6" width="8" height="5.2" rx="2.6"/><rect x="5.6" y="-2.6" width="8" height="5.2" rx="2.6"/></g>`);
      s.push(texto(13, tx + (t.detalle ? 12 : 32), base, f.nombre, c.texto, f.pk ? ' font-weight="700"' : ''));
      const marca = f.marca ? medir(f.marca, 10) + 8 : 0;
      if (f.tipo) s.push(texto(12, tx + w - 12 - marca, base, f.tipo, c.suave, ' text-anchor="end"'));
      if (f.marca) s.push(texto(10, tx + w - 12, base - 0.5, f.marca, c.suave, ' text-anchor="end" font-weight="700"'));
    });
    s.push(`<rect x="${n(tx)}" y="${n(ty)}" width="${w}" height="${n(abajo - ty)}" rx="6" fill="none" stroke="${c.borde}"/>`);
  }
  const [vx, vy, vw, vh] = [lados.x0 - MARGEN, lados.y0 - MARGEN, lados.x1 - lados.x0 + 2 * MARGEN, lados.y1 - lados.y0 + 2 * MARGEN].map(n);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${vw} ${vh}" width="${vw}" height="${vh}" font-family="${LETRA}">${s.join('')}${puntas.join('')}</svg>`;
}
