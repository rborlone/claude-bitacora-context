// Conversión de texto libre a consulta FTS5. Sin dependencias de Node: también la usa el Worker de la nube.

// Palabras vacías: con OR, una coincidencia en "de" o "la" bastaría para traer cualquier documento.
const VACIAS = new Set((
  'a al algo con contra cual cuando de del desde donde el ella ellos en entre era es esa ese eso esta este esto fue ' +
  'ha hay la las le les lo los mas me mi muy no nos o para pero por que se sea ser si sin sobre su sus tambien te tu un una ' +
  'uno unos y ya yo como hacer hace qué cómo ' +
  'an and are as at be by for from how in is it of on or that the this to was what when where which with'
).split(' '));

// Cada palabra entre comillas, unidas con OR, sin palabras vacías (salvo que la consulta tenga solo palabras vacías).
// El ranking BM25 deja arriba lo que coincide con más palabras.
export function consultaFts(texto) {
  const palabras = String(texto).match(/[\p{L}\p{N}_]+/gu) || [];
  const utiles = palabras.filter(p => !VACIAS.has(p.toLowerCase()));
  return (utiles.length ? utiles : palabras).map(p => `"${p}"`).join(' OR ');
}
