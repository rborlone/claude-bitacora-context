// Compara dos textos línea a línea. Devuelve [{ tipo: '=' | '+' | '-', texto }].
const MAX = 4_000_000; // celdas de la tabla; con notas enormes muy distintas se muestra todo quitado y todo agregado

export function comparar(antes, despues) {
  const partir = t => (t ? t.replace(/\r\n/g, '\n').split('\n') : []);
  const a = partir(antes), b = partir(despues);
  let ini = 0, fin = 0;
  while (ini < a.length && ini < b.length && a[ini] === b[ini]) ini++;
  while (fin < a.length - ini && fin < b.length - ini && a[a.length - 1 - fin] === b[b.length - 1 - fin]) fin++;
  const x = a.slice(ini, a.length - fin), y = b.slice(ini, b.length - fin);
  const linea = tipo => texto => ({ tipo, texto });
  return [...a.slice(0, ini).map(linea('=')), ...medio(x, y, linea), ...a.slice(a.length - fin).map(linea('='))];
}

function medio(x, y, linea) {
  if (!x.length || !y.length || x.length * y.length > MAX) return [...x.map(linea('-')), ...y.map(linea('+'))];
  // Subsecuencia común más larga: t[i][j] es la de x[i..] con y[j..].
  const ancho = y.length + 1, t = new Uint32Array((x.length + 1) * ancho);
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) {
    t[i * ancho + j] = x[i] === y[j] ? t[(i + 1) * ancho + j + 1] + 1 : Math.max(t[(i + 1) * ancho + j], t[i * ancho + j + 1]);
  }
  const r = [];
  let i = 0, j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { r.push(linea('=')(x[i])); i++; j++; }
    else if (i < x.length && (j === y.length || t[(i + 1) * ancho + j] >= t[i * ancho + j + 1])) r.push(linea('-')(x[i++]));
    else r.push(linea('+')(y[j++]));
  }
  return r;
}

// Deja solo lo cambiado con algunas líneas alrededor; lo demás queda como { tipo: '…', lineas }.
export function resumir(difs, alrededor = 3) {
  const cerca = new Uint8Array(difs.length);
  difs.forEach((d, i) => { if (d.tipo !== '=') cerca.fill(1, Math.max(0, i - alrededor), i + alrededor + 1); });
  const r = [];
  difs.forEach((d, i) => {
    if (cerca[i]) r.push(d);
    else if (r.at(-1)?.tipo === '…') r.at(-1).lineas++;
    else r.push({ tipo: '…', lineas: 1 });
  });
  return r;
}
