// Copia archivos .md y .csv a las notas tal como están, sin pisar las que ya existen.
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { falla } from './comun.js';
import { decodificar } from './web/csv.js';
import { esCsv, esNota, nombreArchivo, sinExtension, unir } from './web/enlaces.js';

const MAXIMO = 1000;
const IGNORAR = new Set(['node_modules']);

// `desde`: archivos o carpetas; de una carpeta se copia el contenido, con sus subcarpetas. `hacia`: proyecto o carpeta de destino.
export async function importar(boveda, { desde, hacia, base }) {
  const lista = [], r = { copiadas: [], existentes: [], renombradas: [], ilegibles: [], conClaves: [], grandes: [], pendientes: [], error: null, otros: 0, csv: [] };
  // Los CSV suelen traer datos de personas: se copian solo si se piden por su nombre, no por venir dentro de una carpeta.
  const agregar = (abs, carpeta, pedido = false) => {
    const st = lstatSync(abs), nombre = basename(abs);
    if (st.isDirectory()) {
      for (const n of readdirSync(abs).sort()) {
        if (n.startsWith('.') || IGNORAR.has(n)) continue;
        const hijo = join(abs, n);
        agregar(hijo, lstatSync(hijo).isDirectory() ? unir(carpeta, sinExtension(nombreArchivo(`${n}.md`))) : carpeta);
      }
    } else if (st.isFile() && esCsv(nombre) && !pedido) r.csv.push(abs);
    else if (st.isFile() && esNota(nombre)) lista.push({ abs, original: nombre, ruta: unir(carpeta, nombreArchivo(nombre)) });
    else r.otros++;
    if (lista.length > MAXIMO) falla(400, `Son más de ${MAXIMO} notas. Importa por partes`);
  };
  for (const d of [desde].flat()) {
    if (typeof d !== 'string' || !d.trim()) falla(400, 'Falta qué importar');
    let abs = resolve(base, d.trim().replace(/^~(?=\/|$)/, homedir()));
    try { abs = realpathSync(abs); } catch { falla(404, `No existe: ${d}`); }
    if (boveda.raiz && (`${abs}${sep}`.startsWith(boveda.raiz + sep) || `${boveda.raiz}${sep}`.startsWith(abs + sep))) falla(400, 'Eso ya está en la carpeta de notas, o la contiene');
    agregar(abs, hacia, true);
  }
  const una = async ({ abs, original, ruta }) => {
    let texto;
    try { texto = esCsv(ruta) ? decodificar(readFileSync(abs)) : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(abs)); }
    catch { r.ilegibles.push(original); return; }
    try {
      // Un proyecto recién creado trae un Inicio con solo el título: ese sí se reemplaza.
      const previo = ruta === `${hacia}/Inicio.md` ? await leerSiExiste(boveda, ruta) : null;
      if (previo?.texto === `# ${hacia}\n\n`) await boveda.guardar({ ruta, texto, version: previo.version });
      else await boveda.crear({ ruta, texto });
      r.copiadas.push(ruta);
      if (basename(ruta) !== original.normalize('NFC')) r.renombradas.push(`${original} → ${basename(ruta)}`);
    } catch (e) {
      if (e.estado === 409) r.existentes.push(ruta);
      else if (e.estado === 422) r.conClaves.push(ruta);
      else if (e.estado === 413) r.grandes.push(ruta);
      else { r.error ??= e.message; r.pendientes.push(ruta); }
    }
  };
  // De a varias, porque en línea cada nota es una petición. Si algo falla se deja de copiar y se informa lo que faltó.
  let i = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (i < lista.length) { const x = lista[i++]; if (r.error) r.pendientes.push(x.ruta); else await una(x); }
  }));
  for (const l of Object.values(r)) if (Array.isArray(l)) l.sort();
  return r;
}
const leerSiExiste = async (boveda, ruta) => {
  try { return await boveda.leerTexto(ruta); } catch (e) { if (e.estado === 404) return null; throw e; }
};
