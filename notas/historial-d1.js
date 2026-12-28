// Historial de las notas en la nube: quién cambió cada nota, cuándo y qué. Se escribe en el mismo lote que el cambio.
// - Los cambios seguidos de una persona se juntan en una versión, salvo que se borre buena parte del texto.
// - `texto` es NULL en lo que no cambia el contenido (borrar, y mover dentro del proyecto).
// - `apartado`: solo lo ve el administrador general. Son versiones de un proyecto borrado, o de cuando la nota estaba en
//   otro proyecto; así nadie lee por el historial algo que no podía ver.
export const ESQUEMA_HISTORIAL = [
  `CREATE TABLE IF NOT EXISTS notas_historial (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ruta TEXT NOT NULL, accion TEXT NOT NULL, version TEXT NOT NULL, texto TEXT,
    autor TEXT NOT NULL, detalle TEXT, desde TEXT NOT NULL, hasta TEXT NOT NULL, apartado INTEGER NOT NULL DEFAULT 0)`,
  'CREATE INDEX IF NOT EXISTS notas_historial_ruta ON notas_historial (ruta, id)',
];

const JUNTAR = 10 * 60_000; // los cambios seguidos se juntan hasta por 10 minutos
const DIAS = 90; // después queda la última versión de cada día
const COLUMNAS = 'ruta, accion, version, texto, autor, detalle, desde, hasta';
// La versión vigente según el historial; '' si no hay o si lo último fue borrarla.
const ULTIMA = `COALESCE((SELECT CASE h.accion WHEN 'borrar' THEN '' ELSE h.version END FROM notas_historial h WHERE h.ruta = a.ruta ORDER BY h.id DESC LIMIT 1), '')`;

// Qué notas: una lista de rutas, o una ruta con todo lo que tiene dentro.
export const estas = rutas => ({ sql: 'a.ruta IN (SELECT value FROM json_each(?))', args: [JSON.stringify(rutas)] });
export const dentroDe = ruta => ({ sql: '(a.ruta = ? OR substr(a.ruta, 1, length(?)) = ?)', args: [ruta, `${ruta}/`, `${ruta}/`] });

// Va antes de cambiar algo: si lo vigente no está en el historial (notas anteriores a él), lo guarda.
export const asegurar = cuales => ({
  sql: `INSERT INTO notas_historial (${COLUMNAS}) SELECT a.ruta, 'previa', a.version, a.texto, '', NULL, a.modificado, a.modificado
    FROM notas_archivos a WHERE a.borrada = 0 AND a.tipo = 'nota' AND ${cuales.sql} AND a.version <> ${ULTIMA}`,
  args: cuales.args,
});
// Va después: anota lo vigente si es distinto de lo último anotado. Si el cambio no se aplicó, no hace nada.
export const anotar = (cuales, { accion, autor, ahora }) => ({
  sql: `INSERT INTO notas_historial (${COLUMNAS}) SELECT a.ruta, ?, a.version, a.texto, ?, NULL, ?, ?
    FROM notas_archivos a WHERE a.borrada = 0 AND a.tipo = 'nota' AND ${cuales.sql} AND a.version <> ${ULTIMA}`,
  args: [accion, autor, ahora, ahora, ...cuales.args],
});
export const anotarBorrado = (cuales, { autor, ahora }) => ({
  sql: `INSERT INTO notas_historial (${COLUMNAS}) SELECT a.ruta, 'borrar', a.version, NULL, ?, NULL, ?, ?
    FROM notas_archivos a WHERE a.borrada = 1 AND a.tipo = 'nota' AND ${cuales.sql} AND a.version = ${ULTIMA}`,
  args: [autor, ahora, ahora, ...cuales.args],
});
// Una edición: continúa la versión que la misma persona empezó hace poco o crea otra, y reduce lo antiguo.
export const anotarEdicion = (f, { autor, ahora }) => [
  {
    sql: `UPDATE notas_historial SET texto = ?, version = ?, hasta = ?
      WHERE id = (SELECT MAX(id) FROM notas_historial WHERE ruta = ?) AND autor = ? AND accion IN ('crear', 'editar') AND apartado = 0
        AND desde > ? AND version <> ? AND NOT (length(texto) - ? > 200 AND ? < length(texto) * 0.8)
        AND EXISTS (SELECT 1 FROM notas_archivos a WHERE a.ruta = ? AND a.borrada = 0 AND a.version = ?)`,
    args: [f.texto, f.version, ahora, f.ruta, autor, new Date(Date.parse(ahora) - JUNTAR).toISOString(), f.version, f.texto.length, f.texto.length, f.ruta, f.version],
  },
  anotar(estas([f.ruta]), { accion: 'editar', autor, ahora }),
  {
    sql: `DELETE FROM notas_historial WHERE ruta = ? AND hasta < ? AND texto IS NOT NULL AND id NOT IN
      (SELECT MAX(id) FROM notas_historial WHERE ruta = ? AND texto IS NOT NULL GROUP BY substr(hasta, 1, 10))`,
    args: [f.ruta, new Date(Date.parse(ahora) - DIAS * 86400_000).toISOString(), f.ruta],
  },
];

// Deja solo para el administrador general lo que haya de un proyecto. Con `antesDe`, solo lo anterior a esa fecha.
export const apartar = (proyecto, antesDe = '9') => ({
  sql: 'UPDATE notas_historial SET apartado = 1 WHERE substr(ruta, 1, length(?)) = ? AND hasta < ?', args: [`${proyecto}/`, `${proyecto}/`, antesDe],
});

// El historial sigue a la nota. `notas`: pares [ruta vieja, ruta nueva]. `cruza`: pasa a otro proyecto.
export function moverHistorial({ desde, hacia, notas, cruza, autor, ahora }) {
  const viejas = JSON.stringify(notas.map(n => n[0])), pares = JSON.stringify(notas);
  return [
    {
      // Lo ya borrado se va con su carpeta, pero no a otro proyecto.
      sql: `UPDATE notas_historial SET ruta = ? || substr(ruta, length(?) + 1), apartado = MAX(apartado, ?)
        WHERE ${cruza ? 'ruta IN (SELECT value FROM json_each(?))' : '(ruta = ? OR substr(ruta, 1, length(?)) = ?)'}`,
      args: [hacia, desde, cruza ? 1 : 0, ...(cruza ? [viejas] : [desde, `${desde}/`, `${desde}/`])],
    },
    {
      sql: `INSERT INTO notas_historial (${COLUMNAS}) SELECT a.ruta, 'mover', a.version, ${cruza ? 'a.texto' : 'NULL'}, ?, json_extract(j.value, '$[0]'), ?, ?
        FROM json_each(?) j JOIN notas_archivos a ON a.ruta = json_extract(j.value, '$[1]') AND a.borrada = 0`,
      args: [autor, ahora, ahora, pares],
    },
  ];
}

// --- lectura --- `todo`: incluye lo apartado.
const visible = todo => (todo ? '' : 'AND apartado = 0');

export const listarVersiones = (ad, ruta, todo) => ad.todos(
  `SELECT id, accion, autor, detalle, desde, hasta, texto IS NOT NULL AS conTexto FROM notas_historial WHERE ruta = ? ${visible(todo)} ORDER BY id DESC LIMIT 300`, [ruta]);

// El texto de una versión y el de la anterior, para comparar.
export async function leerVersion(ad, ruta, id, todo) {
  const [v, anterior] = await ad.todos(
    `SELECT id, texto FROM notas_historial WHERE ruta = ? AND id <= ? AND texto IS NOT NULL ${visible(todo)} ORDER BY id DESC LIMIT 2`, [ruta, id]);
  return v?.id === id ? { id, texto: v.texto, anterior: anterior?.texto ?? null } : null;
}

export const listarBorradas = (ad, todo) => ad.todos(
  `SELECT ruta, autor, hasta FROM notas_historial h WHERE accion = 'borrar' ${visible(todo)}
    AND id = (SELECT MAX(id) FROM notas_historial u WHERE u.ruta = h.ruta)
    AND NOT EXISTS (SELECT 1 FROM notas_archivos a WHERE a.ruta = h.ruta AND a.borrada = 0) ORDER BY id DESC`);
