// Lo que Claude recibe del proyecto de notas al abrir una sesión: su BITACORA.md y la lista de sus notas. Son operaciones de la API,
// con el token de quien instaló la nube; las llaves personales no las tienen.
import { falla } from '../notas/comun.js';
import { analizar } from '../notas/web/csv.js';
import { esCsv } from '../notas/web/enlaces.js';
import { exigirProyecto } from './memorias.js';

export const NOTA_CONTEXTO = 'BITACORA.md';
const MAX_NOTAS = 40, MAX_TEXTO = 4000;

// La primera línea que dice de qué trata la nota, sin el frontmatter, los títulos ni las marcas de markdown.
export function resumenNota(texto, ruta = '') {
  if (esCsv(ruta)) return `Tabla: ${analizar(texto).filas[0]?.celdas.join(', ') ?? ''}`.replace(/\s+/g, ' ').slice(0, 110).trim();
  const cuerpo = texto.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\s*(\r?\n|$)/, '').replace(/^\s*(```|~~~)[\s\S]*?(^\s*\1|$(?![\s\S]))/gm, '');
  for (const linea of cuerpo.split(/\r?\n/)) {
    if (/^\s*(#{1,6}\s|[-*_=|:\s]*$|#[^\s#]+(\s+#[^\s#]+)*\s*$|\||!\[)/.test(linea)) continue;
    const limpia = linea.replace(/^\s*(>\s*|[-*+]\s+(\[.\]\s+)?|\d+[.)]\s+)+/, '').replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, '$2')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*`]|__/g, '').replace(/\s+/g, ' ').trim();
    if (limpia) return limpia.length > 110 ? `${limpia.slice(0, 109).trimEnd()}…` : limpia;
  }
  return '';
}

async function notasContexto(ad, { repo }) {
  if (typeof repo !== 'string' || !repo) falla(400, 'Falta el repositorio');
  const [de] = await ad.todos('SELECT proyecto FROM proyectos_repos WHERE repo = ?', [repo]);
  if (!de) return { proyecto: null };
  const { proyecto } = de, clave = `${proyecto}/${NOTA_CONTEXTO}`.normalize('NFC').toLowerCase(), prefijo = `${proyecto}/`;
  const suyas = "borrada = 0 AND tipo = 'nota' AND substr(ruta, 1, length(?)) = ? AND clave <> ?", args = [prefijo, prefijo, clave];
  const [[propia], notas, [{ n }], [{ n: memorias }]] = await Promise.all([
    ad.todos("SELECT ruta, substr(texto, 1, ?) AS texto FROM notas_archivos WHERE clave = ? AND borrada = 0 AND tipo = 'nota'", [MAX_TEXTO + 1, clave]),
    ad.todos(`SELECT ruta, substr(texto, 1, 1500) AS texto FROM notas_archivos WHERE ${suyas} ORDER BY modificado DESC LIMIT ?`, [...args, MAX_NOTAS]),
    ad.todos(`SELECT COUNT(*) AS n FROM notas_archivos WHERE ${suyas}`, args),
    ad.todos('SELECT COUNT(*) AS n FROM memorias_datos WHERE proyecto IN (SELECT repo FROM proyectos_repos WHERE proyecto = ?)', [proyecto]),
  ]);
  return {
    proyecto, ruta: propia?.ruta ?? null, texto: propia?.texto.slice(0, MAX_TEXTO) ?? '', recortado: (propia?.texto.length ?? 0) > MAX_TEXTO,
    notas: notas.map(f => ({ ruta: f.ruta, resumen: resumenNota(f.texto, f.ruta) })), total: n, memorias,
  };
}

// Un repositorio pertenece a un solo proyecto: si estaba en otro, se cambia y se devuelve cuál era.
async function notasAsociar(ad, { repo, proyecto }) {
  if (typeof repo !== 'string' || !repo || repo.length > 1000) falla(400, 'Falta el repositorio');
  await exigirProyecto(ad, proyecto);
  const [antes] = await ad.todos('SELECT proyecto FROM proyectos_repos WHERE repo = ?', [repo]);
  await ad.lote([{ sql: 'INSERT INTO proyectos_repos (repo, proyecto) VALUES (?, ?) ON CONFLICT (repo) DO UPDATE SET proyecto = excluded.proyecto', args: [repo, proyecto] }]);
  return { proyecto, antes: antes && antes.proyecto !== proyecto ? antes.proyecto : null };
}

export const OPERACIONES_CONTEXTO = { notasContexto, notasAsociar };
