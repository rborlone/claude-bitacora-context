// La carpeta de notas: archivos .md reales en disco, que también se pueden editar con cualquier otro programa.
// El índice (enlaces, etiquetas) vive en memoria y se pone al día revisando fechas y tamaños en cada operación.
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import {
  conSaltosDe, enProyecto, falla, leerConsulta, lineaDe, ordenar, resultado, tieneEtiquetas, validarNombre, validarProyecto, validarRuta,
} from './comun.js';
import { Indice, esNota, extraerEnlaces, extraerEtiquetas, grafoDe, nombreDe, plano, reescribirEnlaces, unir } from './web/enlaces.js';

const IGNORAR = new Set(['node_modules']);
export const PAPELERA = '.papelera';

const versionDe = datos => createHash('sha1').update(datos).digest('hex');

export function abrirBoveda(ruta) {
  mkdirSync(ruta, { recursive: true });
  const raiz = realpathSync(resolve(ruta));
  const cache = new Map(); // ruta → { mtime, tam, texto, enlaces, etiquetas }
  let foto = { carpetas: [], notas: [], adjuntos: [], indice: new Indice([]), rev: '' };

  // Ruta absoluta de una ruta relativa, sin dejar salir de la carpeta (tampoco por enlaces simbólicos) ni tocar ocultos.
  function absoluta(rel) {
    validarRuta(rel);
    const abs = join(raiz, rel);
    let existente = abs;
    while (!existsSync(existente)) existente = dirname(existente);
    const real = realpathSync(existente);
    if (real !== raiz && !real.startsWith(raiz + sep)) falla(400, 'La ruta sale de la carpeta de notas');
    return abs;
  }
  function escanear() {
    const carpetas = [], notas = [], adjuntos = [], huella = createHash('sha1');
    const recorrer = rel => {
      for (const e of readdirSync(join(raiz, rel), { withFileTypes: true })) {
        if (e.name.startsWith('.') || IGNORAR.has(e.name)) continue;
        const r = unir(rel, e.name);
        if (e.isDirectory()) { carpetas.push(r); huella.update(`${r}/\n`); recorrer(r); continue; }
        if (!e.isFile()) continue;
        if (!esNota(r)) { adjuntos.push(r); huella.update(`${r}\n`); continue; }
        try {
          const st = statSync(join(raiz, r));
          let n = cache.get(r);
          if (!n || n.mtime !== st.mtimeMs || n.tam !== st.size) {
            const texto = readFileSync(join(raiz, r), 'utf8');
            n = { mtime: st.mtimeMs, tam: st.size, texto, enlaces: extraerEnlaces(texto), etiquetas: extraerEtiquetas(texto) };
            cache.set(r, n);
          }
          notas.push(r);
          huella.update(`${r}\t${n.mtime}\t${n.tam}\n`);
        } catch (err) { if (err.code !== 'ENOENT') throw err; } // la borraron mientras se recorría
      }
    };
    recorrer('');
    const vivas = new Set(notas);
    for (const r of cache.keys()) if (!vivas.has(r)) cache.delete(r);
    const rev = huella.digest('hex');
    if (rev !== foto.rev) foto = { carpetas, notas, adjuntos, indice: new Indice([...notas, ...adjuntos]), rev };
    return foto;
  }

  function leerTexto(rel) {
    const abs = absoluta(rel);
    if (!esNota(rel) || !existsSync(abs) || !statSync(abs).isFile()) falla(404, `No existe la nota: ${rel}`);
    const datos = readFileSync(abs);
    let texto;
    try { texto = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(datos); }
    catch { falla(415, 'La nota no está en UTF-8; no se abre para no dañarla'); }
    return { texto, version: versionDe(datos) };
  }

  // Escribe en un temporal y lo renombra, para que nunca quede una nota a medias.
  function escribir(abs, texto, { nueva = false } = {}) {
    const temporal = join(dirname(abs), `.${randomUUID()}.tmp`);
    try {
      writeFileSync(temporal, texto, { mode: nueva ? 0o644 : statSync(abs).mode & 0o777 });
      if (nueva) { linkSync(temporal, abs); unlinkSync(temporal); } // link falla si el destino ya existe
      else renameSync(temporal, abs);
    } catch (e) {
      try { unlinkSync(temporal); } catch {}
      if (e.code === 'EEXIST') falla(409, 'Ya existe una nota con ese nombre');
      throw e;
    }
    return versionDe(texto);
  }

  function enlacesHacia(rel) {
    const { notas, indice } = escanear();
    const salida = [];
    for (const r of notas) {
      if (r === rel) continue;
      const n = cache.get(r);
      const lineas = new Set(n.enlaces.filter(e => indice.resolver(e, r) === rel).map(e => lineaDe(n.texto, e.inicio)));
      if (lineas.size) salida.push({ ruta: r, lineas: [...lineas] });
    }
    return salida;
  }

  return {
    raiz,

    arbol() {
      const f = escanear();
      return {
        nombre: basename(raiz), ruta: raiz, rev: f.rev, carpetas: f.carpetas, adjuntos: f.adjuntos,
        notas: f.notas.map(r => ({ ruta: r, etiquetas: cache.get(r).etiquetas })),
      };
    },
    revision: () => escanear().rev,
    grafo() {
      const { notas, indice } = escanear();
      return grafoDe(notas.map(ruta => ({ ruta, enlaces: cache.get(ruta).enlaces })), indice);
    },

    leer: rel => ({ ruta: rel, ...leerTexto(rel), entrantes: enlacesHacia(rel) }),

    // `version` es la que se leyó: si el archivo cambió por fuera desde entonces, no se pisa.
    guardar({ ruta: rel, texto, version }) {
      if (typeof texto !== 'string') falla(400, 'Falta el texto');
      const previo = leerTexto(rel);
      if (previo.version !== version) falla(409, 'La nota cambió en el disco desde que la abriste');
      const final = conSaltosDe(previo.texto, texto);
      return { version: final === previo.texto ? version : escribir(absoluta(rel), final) };
    },

    crear({ ruta: rel, texto = '' }) {
      if (typeof texto !== 'string') falla(400, 'El texto es inválido');
      if (!esNota(rel ?? '')) rel = `${rel ?? ''}.md`;
      validarNombre(rel);
      const abs = absoluta(rel);
      if (existsSync(abs)) falla(409, `Ya existe: ${rel}`);
      mkdirSync(dirname(abs), { recursive: true });
      return { ruta: rel, version: escribir(abs, texto, { nueva: true }) };
    },

    crearCarpeta({ ruta: rel }) {
      validarNombre(rel);
      const abs = absoluta(rel);
      if (existsSync(abs)) falla(409, `Ya existe: ${rel}`);
      mkdirSync(abs, { recursive: true });
      return { ruta: rel };
    },

    // Un proyecto es una carpeta de primer nivel, que parte con su nota de inicio.
    crearProyecto({ nombre }) {
      validarProyecto(nombre);
      this.crearCarpeta({ ruta: nombre });
      return { nombre, ...this.crear({ ruta: `${nombre}/Inicio.md`, texto: `# ${nombre}\n\n` }) };
    },

    // Renombra o mueve una nota, un adjunto o una carpeta, y corrige los enlaces que dejarían de funcionar.
    mover({ desde, hacia }) {
      const absDesde = absoluta(desde);
      if (!existsSync(absDesde)) falla(404, `No existe: ${desde}`);
      const esCarpeta = lstatSync(absDesde).isDirectory();
      if (!esCarpeta && esNota(desde) && !esNota(hacia ?? '')) hacia = `${hacia ?? ''}.md`;
      const absHacia = absoluta(hacia);
      validarNombre(hacia);
      if (hacia === desde) return { ruta: desde, corregidas: 0 };
      if (esCarpeta && `${hacia}/`.startsWith(`${desde}/`)) falla(400, 'No se puede mover una carpeta dentro de sí misma');
      // En macOS, cambiar solo mayúsculas apunta al mismo archivo.
      if (existsSync(absHacia) && statSync(absHacia).ino !== statSync(absDesde).ino) falla(409, `Ya existe: ${hacia}`);

      const { notas, adjuntos, indice: antes } = escanear();
      const nueva = r => (r === desde ? hacia : esCarpeta && r.startsWith(`${desde}/`) ? hacia + r.slice(desde.length) : r);
      const despues = new Indice([...notas, ...adjuntos].map(nueva));
      const cambios = [];
      for (const r of notas) {
        if (!cache.get(r).enlaces.length) continue;
        let texto;
        try { ({ texto } = leerTexto(r)); } catch (e) { if (e.estado === 415) continue; throw e; }
        const corregido = reescribirEnlaces(texto, r, antes, despues, nueva);
        if (corregido !== texto) cambios.push([nueva(r), corregido]);
      }
      mkdirSync(dirname(absHacia), { recursive: true });
      renameSync(absDesde, absHacia);
      const fallidas = [];
      for (const [r, texto] of cambios) {
        try { escribir(absoluta(r), texto); } catch { fallidas.push(r); }
      }
      return { ruta: hacia, corregidas: cambios.length - fallidas.length, fallidas };
    },

    // Nada se borra de verdad: pasa a .papelera con la fecha en el nombre.
    borrar({ ruta: rel }) {
      const abs = absoluta(rel);
      if (!existsSync(abs)) falla(404, `No existe: ${rel}`);
      const papelera = join(raiz, PAPELERA);
      mkdirSync(papelera, { recursive: true });
      const nombre = `${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}-${randomUUID().slice(0, 4)} ${nombreDe(rel)}`;
      renameSync(abs, join(papelera, nombre));
      return { papelera: `${PAPELERA}/${nombre}`, mensaje: `Quedó en ${PAPELERA}/${nombre}, dentro de la carpeta de notas.` };
    },

    buscar({ consulta, proyecto, limite = 50 }) {
      const { etiquetas, palabras } = leerConsulta(consulta);
      if (!etiquetas.length && !palabras.length) return [];
      const salida = [];
      for (const ruta of escanear().notas) {
        const n = cache.get(ruta);
        if (!enProyecto(ruta, proyecto) || !tieneEtiquetas(n.etiquetas, etiquetas)) continue;
        n.plano ??= plano(n.texto);
        const rutaPlana = plano(ruta);
        if (palabras.every(p => rutaPlana.includes(p) || n.plano.includes(p))) salida.push(resultado({ ruta, texto: n.texto, plano: n.plano }, palabras));
      }
      return ordenar(salida, limite);
    },

    // --- para sincronizar con la nube ---
    leerTexto,
    // Con el nombre exacto: en macOS y Windows, "Plan.md" también encuentra a "PLAN.md".
    existe(rel) {
      const abs = absoluta(rel);
      return existsSync(abs) && readdirSync(dirname(abs)).some(n => n.normalize('NFC') === nombreDe(rel).normalize('NFC'));
    },
    // La versión de cada nota, o `ilegible` si no está en UTF-8.
    versiones() {
      return escanear().notas.map(ruta => {
        const n = cache.get(ruta);
        if (!n.version) {
          try { n.version = leerTexto(ruta).version; } catch (e) { if (e.estado !== 415) throw e; n.version = 'ilegible'; }
        }
        return { ruta, version: n.version, ilegible: n.version === 'ilegible' };
      });
    },
    // Escribe el texto tal cual, sin tocar los saltos de línea. `version` es la que debe haber en el disco (null = ninguna).
    reemplazar({ ruta: rel, texto, version }) {
      const abs = absoluta(rel);
      if (version === null) {
        mkdirSync(dirname(abs), { recursive: true });
        return escribir(abs, texto, { nueva: true });
      }
      if (leerTexto(rel).version !== version) falla(409, 'cambió mientras se sincronizaba');
      return escribir(abs, texto);
    },
    // Proyectos con un .bitacora.json { "modo": "local" }: nunca se suben.
    proyectosLocales: () => escanear().carpetas.filter(c => !c.includes('/')).filter(c => {
      try { return JSON.parse(readFileSync(join(raiz, c, '.bitacora.json'), 'utf8')).modo === 'local'; } catch (e) { return e.code !== 'ENOENT'; }
    }),
    // Quita una carpeta, y las que la contienen, si quedaron vacías.
    quitarVacias(rel) {
      for (let c = rel; c; c = c.includes('/') ? c.slice(0, c.lastIndexOf('/')) : '') {
        try { rmdirSync(absoluta(c)); } catch { return; }
      }
    },

    adjunto(rel) {
      const abs = absoluta(rel);
      if (!existsSync(abs) || !statSync(abs).isFile()) falla(404, `No existe: ${rel}`);
      return readFileSync(abs);
    },
  };
}
