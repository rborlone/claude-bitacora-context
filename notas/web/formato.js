// La barra de formato: qué cambia en el texto cada botón. Funciones puras, sin DOM.
// formatear(acción, texto, desde, hasta) → { desde, hasta, texto, sel: [inicio, fin] }: el tramo que se reemplaza y lo que queda elegido.
const MARCAS = { negrita: '**', cursiva: '*', tachado: '~~', codigo: '`' };
const PREFIJOS = { lista: () => '- ', numerada: i => `${i + 1}. `, tareas: () => '- [ ] ', cita: () => '> ' };
const ES = { lista: /^[-*+] (?!\[[ xX]\] )/, numerada: /^\d+[.)] /, tareas: /^[-*+] \[[ xX]\] /, cita: /^> ?/ };
const LISTA = /^([-*+] \[[ xX]\] |[-*+] |\d+[.)] )/;
const BLOQUES = { // «…» marca lo que queda elegido para escribir encima
  tabla: '| «Columna 1» | Columna 2 | Columna 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |',
  diagrama: '```mermaid\nflowchart LR\n  A[«Inicio»] --> B{¿Listo?}\n  B -- Sí --> C[Fin]\n  B -- No --> A\n```',
  modelo: '```dbml\nTable «clientes» {\n  id int [pk]\n  nombre varchar\n}\n\nTable pedidos {\n  id int [pk]\n  cliente_id int [ref: > clientes.id]\n}\n```',
  separador: '---\n«»',
};

const repetidas = (t, i, paso, c) => { let n = 0; while (t[i] === c) { n++; i += paso; } return n; };

function envolver(marca, t, a, b) {
  if (a === b) { // sin selección: la palabra donde está el cursor
    while (a > 0 && /[\p{L}\p{N}_]/u.test(t[a - 1])) a--;
    while (b < t.length && /[\p{L}\p{N}_]/u.test(t[b])) b++;
  }
  while (a < b && /\s/.test(t[a])) a++;
  while (b > a && /\s/.test(t[b - 1])) b--;
  const n = marca.length, c = marca[0];
  // Con asteriscos, 1 es cursiva, 2 negrita y 3 las dos.
  const tiene = k => (c === '*' ? (n === 1 ? k % 2 === 1 : k >= 2) : k >= n);
  const adentro = Math.min(repetidas(t, a, 1, c), repetidas(t, b - 1, -1, c)), afuera = Math.min(repetidas(t, a - 1, -1, c), repetidas(t, b, 1, c));
  if (b - a > 2 * n && tiene(adentro)) return { desde: a, hasta: b, texto: t.slice(a + n, b - n), sel: [a, b - 2 * n] };
  if (tiene(afuera)) return { desde: a - n, hasta: b + n, texto: t.slice(a, b), sel: [a - n, b - n] };
  return { desde: a, hasta: b, texto: marca + t.slice(a, b) + marca, sel: [a + n, b + n] };
}

function porLineas(t, a, b, cambiar) {
  const desde = t.lastIndexOf('\n', a - 1) + 1;
  if (b > a && t[b - 1] === '\n') b--; // una línea elegida completa no arrastra a la siguiente
  const hasta = t.indexOf('\n', b) < 0 ? t.length : t.indexOf('\n', b);
  const nuevo = cambiar(t.slice(desde, hasta).split('\n')).join('\n');
  return { desde, hasta, texto: nuevo, sel: a === b ? [desde + nuevo.length, desde + nuevo.length] : [desde, desde + nuevo.length] };
}
const sangria = l => /^\s*/.exec(l)[0];

function prefijar(tipo, t, a, b) {
  return porLineas(t, a, b, lineas => {
    const llenas = lineas.filter(l => l.trim()), una = lineas.length === 1;
    const quitar = llenas.length > 0 && llenas.every(l => ES[tipo].test(l.trimStart()));
    let i = 0;
    return lineas.map(l => {
      if (!l.trim() && !una && tipo !== 'cita') return l;
      const s = sangria(l), resto = l.slice(s.length);
      if (quitar) return s + resto.replace(ES[tipo], '');
      return s + PREFIJOS[tipo](i++) + (tipo === 'cita' ? resto : resto.replace(LISTA, ''));
    });
  });
}
const titular = (nivel, t, a, b) => porLineas(t, a, b, lineas => lineas.map(l => (l.trim() || lineas.length === 1 ? `${nivel ? `${'#'.repeat(nivel)} ` : ''}${l.replace(/^\s*#{1,6}\s+/, '')}` : l)));

// Dónde termina lo que hay en el cursor: el bloque de código o las líneas seguidas (una tabla, una lista, un párrafo).
function finDe(lineas, n) {
  let cerco = null;
  for (let i = 0; i < lineas.length; i++) {
    const m = /^\s*(`{3,}|~{3,})(.*)$/.exec(lineas[i]);
    if (cerco && m && m[1][0] === cerco[0] && m[1].length >= cerco.length && !m[2].trim()) { if (i >= n) return i; cerco = null; }
    else if (!cerco && i > n) break;
    else if (!cerco && m) cerco = m[1];
  }
  while (n + 1 < lineas.length && lineas[n].trim() && lineas[n + 1].trim()) n++;
  return n;
}
// Un bloque va en líneas propias, con una en blanco antes y después, y nunca parte en dos lo que ya está escrito.
function insertar(bloque, t, a, b) {
  const lineas = t.split('\n'), n = finDe(lineas, t.slice(0, b).split('\n').length - 1);
  const ini = lineas.slice(0, n).join('\n').length + (n ? 1 : 0), fin = ini + lineas[n].length, vacia = !lineas[n].trim();
  const desde = vacia ? ini : fin, resto = lineas.slice(n + 1);
  const antes = !vacia ? '\n\n' : n && lineas[n - 1].trim() ? '\n' : '';
  const despues = !resto.length || (resto[0].trim()) ? '\n' : '';
  const i = bloque.indexOf('«'), j = bloque.indexOf('»') - 1, pos = desde + antes.length;
  return { desde, hasta: fin, texto: antes + bloque.replace(/[«»]/g, '') + despues, sel: [pos + i, pos + j] };
}

export function formatear(accion, t, a, b = a) {
  const elegido = t.slice(a, b);
  if (accion === 'codigo' && elegido.includes('\n')) return insertarCerco(t, a, b);
  if (MARCAS[accion]) return envolver(MARCAS[accion], t, a, b);
  if (PREFIJOS[accion]) return prefijar(accion, t, a, b);
  if (/^titulo[0-6]$/.test(accion)) return titular(+accion.at(-1), t, a, b);
  if (BLOQUES[accion]) return insertar(BLOQUES[accion], t, a, b);
  if (accion === 'nota') return { desde: a, hasta: b, texto: `[[${elegido}]]`, sel: [a + 2, b + 2] };
  if (accion === 'enlace') {
    const url = /^(https?:\/\/|www\.)\S+$/i.test(elegido.trim());
    const nombre = url ? 'texto' : elegido || 'texto', destino = url ? elegido.trim() : 'https://';
    const ini = a + (url || !elegido ? 1 : nombre.length + 3);
    return { desde: a, hasta: b, texto: `[${nombre}](${destino})`, sel: [ini, ini + (url || !elegido ? nombre : destino).length] };
  }
  throw new Error(`Formato desconocido: ${accion}`);
}
function insertarCerco(t, a, b) {
  return porLineas(t, a, b, lineas => (/^```/.test(lineas[0]) && /^```\s*$/.test(lineas.at(-1)) ? lineas.slice(1, -1) : ['```', ...lineas, '```']));
}
