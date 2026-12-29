// Copia archivos .md a las notas tal como están, sin pisar las que ya existen.
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { falla } from './comun.js';
import { esNota, unir } from './web/enlaces.js';

const MAXIMO = 1000;
const IGNORAR = new Set(['node_modules']);
const nombreValido = n => n.replace(/\.md$/i, '').replace(/[:*?"<>|#^[\]\\\x00-\x1f]/g, '-').replace(/^[ .]+|[ .]+$/g, '').slice(0, 190) || 'Sin nombre';

// `desde`: archivos o carpetas; de una carpeta se copia el contenido, con sus subcarpetas. `hacia`: proyecto o carpeta de destino.
export function importar(boveda, { desde, hacia, base }) {
  const lista = [], r = { copiadas: [], existentes: [], renombradas: [], ilegibles: [], otros: 0 };
  const agregar = (abs, carpeta) => {
    const st = lstatSync(abs), nombre = basename(abs);
    if (st.isDirectory()) {
      for (const n of readdirSync(abs).sort()) {
        if (n.startsWith('.') || IGNORAR.has(n)) continue;
        const hijo = join(abs, n);
        agregar(hijo, lstatSync(hijo).isDirectory() ? unir(carpeta, nombreValido(`${n}.md`)) : carpeta);
      }
    } else if (st.isFile() && esNota(nombre)) lista.push({ abs, original: nombre, ruta: unir(carpeta, `${nombreValido(nombre)}.md`) });
    else r.otros++;
    if (lista.length > MAXIMO) falla(400, `Son más de ${MAXIMO} notas. Importa por partes`);
  };
  for (const d of [desde].flat()) {
    if (typeof d !== 'string' || !d.trim()) falla(400, 'Falta qué importar');
    let abs = resolve(base, d.trim().replace(/^~(?=\/|$)/, homedir()));
    try { abs = realpathSync(abs); } catch { falla(404, `No existe: ${d}`); }
    if (`${abs}${sep}`.startsWith(boveda.raiz + sep) || `${boveda.raiz}${sep}`.startsWith(abs + sep)) falla(400, 'Eso ya está en la carpeta de notas, o la contiene');
    agregar(abs, hacia);
  }
  for (const { abs, original, ruta } of lista) {
    let texto;
    try { texto = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(abs)); }
    catch { r.ilegibles.push(original); continue; }
    try {
      // Un proyecto recién creado trae un Inicio con solo el título: ese sí se reemplaza.
      const previo = boveda.existe(ruta) ? boveda.leerTexto(ruta) : null;
      if (previo && ruta === `${hacia}/Inicio.md` && previo.texto === `# ${hacia}\n\n`) boveda.reemplazar({ ruta, texto, version: previo.version });
      else boveda.crear({ ruta, texto });
      r.copiadas.push(ruta);
      if (basename(ruta) !== original) r.renombradas.push(`${original} → ${basename(ruta)}`);
    } catch (e) { if (e.estado !== 409) throw e; r.existentes.push(ruta); }
  }
  return r;
}
