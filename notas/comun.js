// Lo común a las notas en disco (boveda.js) y en la nube (notas-d1.js). Sin dependencias de Node.
import { carpetaDe, nombreDe, plano, proyectoDe, separarFrontmatter, sinMd } from './web/enlaces.js';

export class ErrorNotas extends Error {
  constructor(estado, mensaje) { super(mensaje); this.estado = estado; }
}
export const falla = (estado, mensaje) => { throw new ErrorNotas(estado, mensaje); };

export const CABECERAS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src blob: data: https:; " +
    "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

// Rutas relativas a la carpeta de notas, sin salir de ella ni tocar archivos ocultos.
export function validarRuta(rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 1000 || /[\\\0]/.test(rel)) falla(400, 'Ruta inválida');
  if (rel.split('/').some(p => !p || p.startsWith('.') || p === 'node_modules')) falla(400, `Ruta inválida: ${rel}`);
}
// Los nombres nuevos deben servir en todos los sistemas y poder escribirse dentro de [[ ]].
export function validarNombre(rel) {
  validarRuta(rel);
  for (const p of rel.split('/')) {
    if (/[:*?"<>|#^[\]\x00-\x1f]/.test(p) || /[. ]$|^ /.test(p) || p.length > 200) {
      falla(400, `Nombre no permitido: "${p}". Evita : * ? " < > | # ^ [ ] y los espacios al inicio o al final`);
    }
  }
}
export function validarProyecto(nombre) {
  if (typeof nombre !== 'string' || nombre.includes('/')) falla(400, 'El nombre del proyecto no puede llevar "/"');
  validarNombre(nombre);
}

// Al guardar desde el navegador se conservan los saltos de línea de Windows que tenía la nota.
export const conSaltosDe = (previo, texto) => (previo.includes('\r\n') ? texto.replace(/\r?\n/g, '\r\n') : texto);

// Todas las palabras deben aparecer (en la ruta o el texto). "#x" filtra por etiqueta.
export function leerConsulta(consulta) {
  const terminos = plano(String(consulta ?? '').slice(0, 300)).split(/\s+/).filter(Boolean).slice(0, 15);
  return { etiquetas: terminos.filter(t => /^#./.test(t)).map(t => t.slice(1)), palabras: terminos.filter(t => t[0] !== '#') };
}
export function tieneEtiquetas(propias, buscadas) {
  const p = propias.map(plano);
  return buscadas.every(t => p.some(e => e === t || e.startsWith(`${t}/`)));
}
export const enProyecto = (ruta, proyecto) => !proyecto || proyectoDe(ruta) === proyecto;

export function puntosDeRuta(rutaNota, palabras) {
  const titulo = plano(sinMd(nombreDe(rutaNota))), ruta = plano(rutaNota);
  return palabras.reduce((n, p) => n + (titulo === p ? 100 : titulo.startsWith(p) ? 50 : titulo.includes(p) ? 30 : ruta.includes(p) ? 10 : 0), 0);
}
export function resultado({ ruta, texto, plano: textoPlano }, palabras) {
  const puntos = palabras.reduce((n, p) => n + Math.min(textoPlano.split(p).length - 1, 10), puntosDeRuta(ruta, palabras));
  const cuerpo = separarFrontmatter(texto).largo;
  const pos = palabras.map(p => textoPlano.indexOf(p, cuerpo)).find(i => i >= 0) ?? -1;
  return { ruta, carpeta: carpetaDe(ruta), linea: pos < 0 ? '' : fragmento(texto.normalize('NFC'), pos), puntos };
}
export const ordenar = (r, limite) => r.sort((a, b) => b.puntos - a.puntos || a.ruta.localeCompare(b.ruta)).slice(0, limite);

function fragmento(texto, pos) {
  const ini = Math.max(texto.lastIndexOf('\n', pos - 1) + 1, pos - 60);
  const salto = texto.indexOf('\n', pos);
  return texto.slice(ini, Math.min(salto < 0 ? texto.length : salto, ini + 180)).trim();
}
export function lineaDe(texto, pos) {
  const ini = texto.lastIndexOf('\n', pos - 1) + 1, fin = texto.indexOf('\n', pos);
  return texto.slice(ini, fin < 0 ? undefined : fin).trim().slice(0, 240);
}
