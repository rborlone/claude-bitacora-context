// Lectura y escritura de CSV. Sin dependencias de Node: lo usan el servidor, las herramientas de Claude y la interfaz web.
// Cada fila guarda su texto original (`crudo`), así que al editar una celda las demás filas quedan tal como venían.
const SEPARADORES = [',', ';', '\t', '|'];

// Del archivo al texto: UTF-8, el "texto Unicode" de Excel (UTF-16) o, si no, Windows-1252, que es lo común en Excel en español.
export function decodificar(bytes) {
  const b = new Uint8Array(bytes);
  let texto;
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) texto = new TextDecoder(b[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(b);
  else try { texto = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { texto = new TextDecoder('windows-1252').decode(b); }
  return texto.replace(/\r(?!\n)/g, '\n');
}

function partir(texto, sep) {
  const filas = [];
  let i = 0, ini = 0, celdas = [], roto = false;
  while (i <= texto.length) {
    let valor = '';
    if (texto[i] === '"') { // las comillas solo cuentan al comienzo de la celda
      let j = i + 1;
      for (;;) {
        const k = texto.indexOf('"', j);
        if (k < 0) { valor += texto.slice(j); i = texto.length; roto = true; break; }
        valor += texto.slice(j, k);
        if (texto[k + 1] !== '"') { i = k + 1; break; }
        valor += '"'; j = k + 2;
      }
    }
    const a = i;
    while (i < texto.length && texto[i] !== sep && texto[i] !== '\n') i++;
    const fin = texto[i] !== sep && texto[i - 1] === '\r' && i > a ? i - 1 : i;
    celdas.push(valor + texto.slice(a, fin));
    if (texto[i] === sep) { i++; continue; }
    filas.push({ celdas, crudo: texto.slice(ini, fin) });
    celdas = [];
    ini = ++i;
    if (i === texto.length) break; // el salto final no es otra fila
  }
  return { filas, roto };
}

function separadorDe(texto) {
  let mejor = ',', puntos = 0;
  for (const s of SEPARADORES) {
    const { filas } = partir(texto.slice(0, 20_000), s);
    const n = filas[0].celdas.length - 1, muestra = filas.slice(1, 10).filter(f => f.crudo);
    const p = n && n + (muestra.every(f => f.celdas.length === n + 1) ? 1000 : 0);
    if (p > puntos) { mejor = s; puntos = p; }
  }
  return mejor;
}

// → { filas: [{ celdas, crudo }], sep, salto, prefijo, final, roto }. La primera fila son los títulos. `roto`: quedó una comilla sin cerrar.
export function analizar(texto, sepFijo) {
  const prefijo = /^\uFEFF?(sep=.\r?\n)?/i.exec(texto)[0], cuerpo = texto.slice(prefijo.length);
  const sep = sepFijo ?? /sep=(.)/i.exec(prefijo)?.[1] ?? separadorDe(cuerpo);
  const { filas, roto } = cuerpo ? partir(cuerpo, sep) : { filas: [], roto: false };
  return { filas, sep, salto: cuerpo.includes('\r\n') ? '\r\n' : '\n', prefijo, final: !cuerpo || cuerpo.endsWith('\n'), roto };
}

export const escribirFila = (celdas, sep) => celdas.map(c => (c.includes(sep) || /["\r\n]|^\s|\s$/.test(c) ? `"${c.replaceAll('"', '""')}"` : c)).join(sep);
export const escribirCsv = ({ filas, sep, salto, prefijo, final }) =>
  prefijo + filas.map(f => f.crudo ?? escribirFila(f.celdas, sep)).join(salto) + (final && filas.length ? salto : '');

export const columnasDe = filas => filas.reduce((n, f) => Math.max(n, f.celdas.length), 0);
export const NOMBRE_SEPARADOR = { ',': 'coma', ';': 'punto y coma', '\t': 'tabulación', '|': 'barra' };
