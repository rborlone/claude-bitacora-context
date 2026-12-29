// Diagramas de las notas: Mermaid y modelos de base de datos en DBML. Es pesado: la app lo carga solo si la nota tiene alguno.
import mermaid from 'mermaid';
import { Compiler, DEFAULT_ENTRY, MemoryProjectLayout } from '@dbml/parse';
import { modeloAMermaid } from './modelo.js';

export function dbmlAMermaid(texto) {
  const archivos = new MemoryProjectLayout();
  archivos.setSource(DEFAULT_ENTRY, texto);
  const r = new Compiler(archivos).interpretFile(DEFAULT_ENTRY);
  const [e] = r.getErrors();
  if (e) {
    const linea = (e.nodeOrToken?.startPos ?? e.start)?.line;
    throw new Error(`${linea === undefined ? '' : `Línea ${linea + 1}: `}${e.message ?? e.diagnostic}`);
  }
  const db = r.getValue();
  if (!db?.tables.length) throw new Error('El modelo no tiene tablas');
  return modeloAMermaid(db);
}

let numero = 0, fila = Promise.resolve();
// tipo: 'mermaid' o 'dbml'. Devuelve el SVG como texto; quien lo use debe mostrarlo como imagen, para que nada de adentro se ejecute.
export function dibujar(tipo, texto, { oscuro = false } = {}) {
  const tarea = fila.then(async () => { // de a uno: la configuración es global
    const codigo = tipo === 'dbml' ? dbmlAMermaid(texto) : texto;
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false, theme: oscuro ? 'dark' : 'default', fontFamily: 'system-ui, sans-serif' });
    return (await mermaid.render(`diagrama-${++numero}`, codigo)).svg;
  });
  fila = tarea.catch(() => {});
  return tarea;
}
