// Las notas en la nube (Cloudflare D1). Lo usan dos Workers: el de la API, con las operaciones de sincronización, y el de
// la app en línea, con las mismas operaciones que boveda.js. `ad` es el adaptador descrito en motor.js.
// Lo borrado queda marcado, con su texto, para que las demás máquinas se enteren y para poder recuperarlo.
import {
  conSaltosDe, enProyecto, falla, leerConsulta, lineaDe, ordenar, puntosDeRuta, resultado, tieneEtiquetas, validarNombre, validarProyecto, validarRuta,
} from './comun.js';
import {
  ESQUEMA_HISTORIAL, anotar, anotarBorrado, anotarEdicion, apartar, asegurar, dentroDe, estas, leerVersion, listarBorradas, listarVersiones, moverHistorial,
} from './historial-d1.js';
import { Indice, carpetaDe, conExtension, enlacesDe, esCsv, esNota, etiquetasDe, grafoDe, plano, proyectoDe, reescribirEnlaces } from './web/enlaces.js';

export const ESQUEMA_NOTAS = [
  `CREATE TABLE IF NOT EXISTS notas_archivos (
    ruta TEXT PRIMARY KEY, clave TEXT NOT NULL, ruta_plana TEXT NOT NULL, tipo TEXT NOT NULL, texto TEXT NOT NULL, plano TEXT NOT NULL,
    version TEXT NOT NULL, enlaces TEXT NOT NULL, etiquetas TEXT NOT NULL, modificado TEXT NOT NULL,
    borrada INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL)`,
  // Dos notas que solo se distinguen por mayúsculas chocarían en macOS y Windows.
  'CREATE UNIQUE INDEX IF NOT EXISTS notas_clave ON notas_archivos (clave) WHERE borrada = 0',
  'CREATE INDEX IF NOT EXISTS notas_rev ON notas_archivos (rev)',
  ...ESQUEMA_HISTORIAL,
];

const MAX_BYTES = 900_000; // una fila de D1 admite 2 MB y guarda el texto dos veces (tal cual y sin tildes)
const SIGUIENTE = '(SELECT COALESCE(MAX(rev), 0) + 1 FROM notas_archivos)';
const DATOS = ['clave', 'ruta_plana', 'tipo', 'texto', 'plano', 'version', 'enlaces', 'etiquetas', 'modificado'];
const claveDe = r => r.normalize('NFC').toLowerCase();

async function filaDe(ruta, texto) {
  const bytes = new TextEncoder().encode(texto);
  if (bytes.length > MAX_BYTES) falla(413, 'La nota es demasiado grande para la nube (máximo 900 KB)');
  const sha = new Uint8Array(await crypto.subtle.digest('SHA-1', bytes));
  return {
    ruta, clave: claveDe(ruta), ruta_plana: plano(ruta), tipo: 'nota', texto, plano: plano(texto),
    version: Array.from(sha, b => b.toString(16).padStart(2, '0')).join(''), // la misma que calcula boveda.js
    enlaces: JSON.stringify(enlacesDe(ruta, texto).map(e => ({ tipo: e.tipo, destino: e.destino, linea: lineaDe(texto, e.inicio) }))),
    etiquetas: JSON.stringify(etiquetasDe(ruta, texto)), modificado: new Date().toISOString(),
  };
}
const viva = async (ad, ruta) => (await ad.todos('SELECT texto, version FROM notas_archivos WHERE ruta = ? AND borrada = 0 AND tipo = ?', [ruta, 'nota']))[0];

// Crea una fila; si había una borrada con esa ruta, la reemplaza. Devuelve false si ya existe una viva.
async function insertar(ad, f, { autor, accion = 'crear' }) {
  const cual = estas([f.ruta]);
  try {
    const [, { filas }] = await ad.lote([asegurar(cual), {
      sql: `INSERT INTO notas_archivos (ruta, ${DATOS.join(', ')}, rev) VALUES (?, ${DATOS.map(() => '?').join(', ')}, ${SIGUIENTE})
        ON CONFLICT (ruta) DO UPDATE SET ${DATOS.map(c => `${c} = excluded.${c}`).join(', ')}, rev = excluded.rev, borrada = 0
        WHERE notas_archivos.borrada = 1 RETURNING ruta`,
      args: [f.ruta, ...DATOS.map(c => f[c])],
    }, anotar(cual, { accion, autor, ahora: f.modificado })]);
    return filas.length > 0;
  } catch (e) { if (/UNIQUE/i.test(e.message)) return false; throw e; }
}

// --- sincronización ---
async function notasRevision(ad) { return (await ad.todos('SELECT COALESCE(MAX(rev), 0) AS rev FROM notas_archivos'))[0].rev; }

// Solo quien avisa que entiende los CSV los recibe: un equipo con una versión anterior los bajaría, no los vería en su carpeta y los
// borraría de la nube.
async function notasLista(ad, { csv } = {}) {
  return (await ad.todos("SELECT ruta, version, borrada FROM notas_archivos WHERE tipo = 'nota'")).filter(f => csv === true || !esCsv(f.ruta)).map(f => ({ ...f, borrada: !!f.borrada }));
}

async function notasLeer(ad, { ruta }) { return (await viva(ad, ruta)) ?? null; }

// `base` es la versión que se cree vigente (null = no existe). Repetir la misma escritura no falla.
async function escribir(ad, { ruta, texto, base = null }, { autor, accion = 'editar' }) {
  validarRuta(ruta);
  if (!esNota(ruta) || typeof texto !== 'string') falla(400, 'Nota inválida');
  const f = await filaDe(ruta, texto);
  const ok = base === null ? await insertar(ad, f, { autor, accion: accion === 'editar' ? 'crear' : accion }) : (await ad.lote([asegurar(estas([ruta])), {
    sql: `UPDATE notas_archivos SET ${DATOS.map(c => `${c} = ?`).join(', ')}, rev = ${SIGUIENTE} WHERE ruta = ? AND borrada = 0 AND version = ? RETURNING ruta`,
    args: [...DATOS.map(c => f[c]), ruta, base],
  }, ...(accion === 'editar' ? anotarEdicion(f, { autor, ahora: f.modificado }) : [anotar(estas([ruta]), { accion, autor, ahora: f.modificado })])]))[1].filas.length > 0;
  if (!ok && (await viva(ad, ruta))?.version !== f.version) falla(409, base === null ? `Ya existe: ${ruta}` : 'La nota cambió desde que la abriste');
  return { version: f.version };
}

// Lo que llega de un equipo no trae la persona, solo el nombre del equipo y si lo escribió Claude.
const autorEquipo = (equipo, claude) => `${claude === true ? 'claude' : 'equipo'}:${String(equipo ?? '').slice(0, 60)}`;
const notasEscribir = (ad, { equipo, claude, ...n }, autor = autorEquipo(equipo, claude)) => escribir(ad, n, { autor });

async function notasBorrar(ad, { ruta, base, equipo, claude }, autor = autorEquipo(equipo, claude)) {
  const ahora = new Date().toISOString(), cual = estas([ruta]);
  const [, { filas }] = await ad.lote([asegurar(cual), {
    sql: `UPDATE notas_archivos SET borrada = 1, modificado = ?, rev = ${SIGUIENTE} WHERE ruta = ? AND borrada = 0 AND version = ? RETURNING ruta`,
    args: [ahora, ruta, base],
  }, anotarBorrado(cual, { autor, ahora })]);
  if (!filas.length && await viva(ad, ruta)) falla(409, 'La nota cambió desde que la abriste');
  return true;
}

// Las operaciones de bovedaD1 que usa Claude, por la API o con una llave personal. Los proyectos se renombran y borran solo desde
// la app, para que sus permisos se actualicen.
const METODOS = new Set(['arbol', 'leer', 'buscar', 'crear', 'guardar', 'crearProyecto', 'mover', 'borrar']);
export function llamarBoveda(boveda, { metodo, args }) {
  if (!METODOS.has(metodo)) falla(400, 'Operación desconocida');
  const ruta = metodo === 'mover' ? args?.desde : metodo === 'borrar' ? args?.ruta : null;
  if (typeof ruta === 'string' && !esNota(ruta) && (!ruta.includes('/') || (metodo === 'mover' && !args.hacia?.includes?.('/')))) {
    falla(400, 'Los proyectos se renombran o borran desde la app, para que sus permisos se actualicen');
  }
  return boveda[metodo](args ?? {});
}
const notasBoveda = (ad, { equipo, claude, ...c }) => llamarBoveda(bovedaD1(ad, { autor: autorEquipo(equipo, claude) }), c);

export const OPERACIONES_NOTAS = { notasRevision, notasLista, notasLeer, notasEscribir, notasBorrar, notasBoveda };

// --- la app en línea ---
// `ve(ruta)` dice qué puede ver la persona; lo demás es como si no existiera. Quien llama comprueba las rutas que recibe.
// `autor` queda en el historial, y `todo` permite ver las versiones apartadas (historial-d1.js).
export function bovedaD1(ad, { ve = () => true, autor = '', todo = true } = {}) {
  const todas = columnas => ad.todos(`SELECT ruta, tipo, ${columnas} FROM notas_archivos WHERE borrada = 0`);
  const vivas = async columnas => (await todas(columnas)).filter(f => ve(f.ruta) || (f.tipo === 'carpeta' && ve(`${f.ruta}/`)));
  const existe = (filas, ruta) => filas.some(f => claveDe(f.ruta) === claveDe(ruta) || claveDe(f.ruta).startsWith(`${claveDe(ruta)}/`));
  const rutasDe = filas => filas.filter(f => f.tipo === 'nota').map(f => f.ruta);

  const boveda = {
    async arbol() {
      const [rev, filas] = [await notasRevision(ad), await vivas('etiquetas')];
      const carpetas = new Set();
      for (const f of filas) {
        if (f.tipo === 'carpeta') carpetas.add(f.ruta);
        for (let c = carpetaDe(f.ruta); c; c = carpetaDe(c)) carpetas.add(c);
      }
      return {
        nombre: 'Notas', ruta: 'En línea', rev, carpetas: [...carpetas], adjuntos: [],
        notas: filas.filter(f => f.tipo === 'nota').map(f => ({ ruta: f.ruta, etiquetas: JSON.parse(f.etiquetas) })),
      };
    },
    revision: () => notasRevision(ad),
    // Solo con las notas que la persona ve: un enlace a otra aparece como si la nota no existiera.
    async grafo() {
      const filas = (await vivas('enlaces')).filter(f => f.tipo === 'nota');
      return grafoDe(filas.map(f => ({ ruta: f.ruta, enlaces: JSON.parse(f.enlaces) })), new Indice(rutasDe(filas)));
    },

    async leer(ruta) {
      validarRuta(ruta);
      const n = await viva(ad, ruta);
      if (!n) falla(404, `No existe la nota: ${ruta}`);
      const filas = await vivas('enlaces');
      const indice = new Indice(rutasDe(filas));
      const entrantes = [];
      for (const f of filas) {
        if (f.ruta === ruta || f.enlaces === '[]') continue;
        const lineas = new Set(JSON.parse(f.enlaces).filter(e => indice.resolver(e, f.ruta) === ruta).map(e => e.linea));
        if (lineas.size) entrantes.push({ ruta: f.ruta, lineas: [...lineas] });
      }
      return { ruta, ...n, entrantes };
    },

    async guardar({ ruta, texto, version }) {
      if (typeof texto !== 'string') falla(400, 'Falta el texto');
      validarRuta(ruta);
      const previo = await viva(ad, ruta);
      if (!previo) falla(404, `No existe la nota: ${ruta}`);
      if (previo.version !== version) falla(409, 'La nota cambió desde que la abriste');
      const final = conSaltosDe(previo.texto, texto);
      return final === previo.texto ? { version } : escribir(ad, { ruta, texto: final, base: version }, { autor });
    },

    async crear({ ruta, texto = '' }) {
      if (typeof texto !== 'string') falla(400, 'El texto es inválido');
      if (!esNota(ruta ?? '')) ruta = `${ruta ?? ''}.md`;
      validarNombre(ruta);
      const f = await filaDe(ruta, texto);
      if (!await insertar(ad, f, { autor })) falla(409, `Ya existe: ${ruta}`);
      return { ruta, version: f.version };
    },

    async crearCarpeta({ ruta }) {
      validarNombre(ruta);
      if (existe(await vivas('version'), ruta)) falla(409, `Ya existe: ${ruta}`);
      if (!await insertar(ad, { ...await filaDe(ruta, ''), tipo: 'carpeta' }, { autor })) falla(409, `Ya existe: ${ruta}`);
      return { ruta };
    },

    async crearProyecto({ nombre }) {
      validarProyecto(nombre);
      const inicio = new Date().toISOString();
      await boveda.crearCarpeta({ ruta: nombre });
      await ad.lote([apartar(nombre, inicio)]); // por si hubo otro proyecto con el mismo nombre
      return { nombre, ...await boveda.crear({ ruta: `${nombre}/Inicio.md`, texto: `# ${nombre}\n\n` }) };
    },

    // `ademas`: sentencias que se ejecutan en la misma transacción.
    async mover({ desde, hacia, ademas = [] }) {
      validarRuta(desde);
      const rev = await notasRevision(ad);
      const filas = await todas('enlaces');
      const suyas = filas.filter(f => f.ruta === desde || f.ruta.startsWith(`${desde}/`));
      if (!suyas.length) falla(404, `No existe: ${desde}`);
      const nota = suyas.some(f => f.ruta === desde && f.tipo === 'nota');
      if (nota) hacia = conExtension(desde, hacia);
      validarNombre(hacia);
      if (hacia === desde) return { ruta: desde, corregidas: 0 };
      if (!nota && `${hacia}/`.startsWith(`${desde}/`)) falla(400, 'No se puede mover una carpeta dentro de sí misma');
      if (existe(filas.filter(f => !suyas.includes(f)), hacia)) falla(409, `Ya existe: ${hacia}`);

      const nueva = r => (r === desde ? hacia : !nota && r.startsWith(`${desde}/`) ? hacia + r.slice(desde.length) : r);
      // Los enlaces de otros proyectos también se corrigen. Pero en las notas que la persona ve, un enlace a algo que no
      // ve se trata como inexistente: corregirlo escribiría en su nota el nombre de un proyecto ajeno.
      const indices = rutas => [new Indice(rutas), new Indice(rutas.map(nueva))];
      const completos = indices(rutasDe(filas)), propios = indices(rutasDe(filas).filter(ve));
      const corregidas = [], conEnlaces = [];
      for (const f of filas) {
        const origen = nueva(f.ruta);
        const [antes, despues] = ve(f.ruta) ? propios : completos;
        const revisar = JSON.parse(f.enlaces).some(e => {
          const destino = antes.resolver(e, f.ruta);
          return destino ? despues.resolver(e, origen) !== nueva(destino) : e.tipo === 'md' && origen !== f.ruta;
        });
        if (!revisar) continue;
        const { texto } = await viva(ad, f.ruta);
        const corregido = reescribirEnlaces(texto, f.ruta, antes, despues, nueva);
        if (corregido !== texto) { corregidas.push(await filaDe(origen, corregido)); conEnlaces.push(f.ruta); }
      }

      // Todo o nada: si algo cambió desde que se leyó, la primera sentencia falla y se deshace el lote completo.
      const ahora = new Date().toISOString();
      const pares = JSON.stringify(suyas.map(f => [f.ruta, nueva(f.ruta), claveDe(nueva(f.ruta)), plano(nueva(f.ruta))]));
      const notas = suyas.filter(f => f.tipo === 'nota').map(f => [f.ruta, nueva(f.ruta)]);
      const renombraProyecto = !nota && !desde.includes('/') && !hacia.includes('/');
      const cruza = !renombraProyecto && (nota ? proyectoDe(desde) !== proyectoDe(hacia) : proyectoDe(`${desde}/x`) !== proyectoDe(`${hacia}/x`));
      const copiadas = ['tipo', 'texto', 'plano', 'version', 'enlaces', 'etiquetas'];
      try {
        await ad.lote([
          { sql: "SELECT json(CASE WHEN COALESCE(MAX(rev), 0) = ? THEN '1' ELSE 'cambio' END) AS ok FROM notas_archivos", args: [rev] },
          asegurar(estas([...notas.map(n => n[0]), ...conEnlaces])),
          { sql: `UPDATE notas_archivos SET borrada = 1, modificado = ?, rev = ? WHERE borrada = 0
              AND ruta IN (SELECT json_extract(value, '$[0]') FROM json_each(?))`, args: [ahora, rev + 1, pares] },
          { sql: `INSERT INTO notas_archivos (ruta, clave, ruta_plana, ${copiadas.join(', ')}, modificado, rev)
              SELECT json_extract(j.value, '$[1]'), json_extract(j.value, '$[2]'), json_extract(j.value, '$[3]'),
                ${copiadas.map(c => `a.${c}`).join(', ')}, ?, ?
              FROM json_each(?) j JOIN notas_archivos a ON a.ruta = json_extract(j.value, '$[0]') WHERE true
              ON CONFLICT (ruta) DO UPDATE SET clave = excluded.clave, ruta_plana = excluded.ruta_plana,
                ${copiadas.map(c => `${c} = excluded.${c}`).join(', ')}, modificado = excluded.modificado, rev = excluded.rev, borrada = 0`,
          args: [ahora, rev + 1, pares] },
          ...(renombraProyecto ? [apartar(hacia)] : []),
          ...moverHistorial({ desde, hacia, notas, cruza, autor, ahora }),
          ...corregidas.map(f => ({
            sql: `UPDATE notas_archivos SET ${DATOS.map(c => `${c} = ?`).join(', ')}, rev = ? WHERE ruta = ?`,
            args: [...DATOS.map(c => f[c]), rev + 1, f.ruta],
          })),
          anotar(estas(corregidas.map(f => f.ruta)), { accion: 'enlaces', autor, ahora }),
          ...ademas,
        ]);
      } catch (e) {
        if (/malformed JSON/i.test(e.message)) falla(409, 'Las notas cambiaron mientras se movía. Inténtalo de nuevo');
        throw e;
      }
      return { ruta: hacia, corregidas: corregidas.filter(f => ve(f.ruta)).length };
    },

    async borrar({ ruta }) {
      validarRuta(ruta);
      const ahora = new Date().toISOString(), cuales = dentroDe(ruta);
      const [, { filas }] = await ad.lote([asegurar(cuales), {
        sql: `UPDATE notas_archivos SET borrada = 1, modificado = ?, rev = ${SIGUIENTE}
          WHERE borrada = 0 AND (ruta = ? OR substr(ruta, 1, length(?)) = ?) RETURNING ruta`,
        args: [ahora, ruta, `${ruta}/`, `${ruta}/`],
      }, anotarBorrado(cuales, { autor, ahora }), ...(ruta.includes('/') ? [] : [apartar(ruta)])]);
      if (!filas.length) falla(404, `No existe: ${ruta}`);
      return { mensaje: 'Se borró. Puedes recuperarla en "Notas borradas".' };
    },

    async historial(ruta) {
      validarRuta(ruta);
      const versiones = await listarVersiones(ad, ruta, todo);
      // De dónde vino, solo si la persona puede ver ese lugar.
      return { ruta, versiones: versiones.map(v => ({ ...v, conTexto: !!v.conTexto, detalle: v.detalle && ve(v.detalle) ? v.detalle : null })) };
    },
    async version(ruta, id) {
      validarRuta(ruta);
      return await leerVersion(ad, ruta, Number(id) || 0, todo) ?? falla(404, 'Esa versión ya no está en el historial');
    },
    async borradas() { return (await listarBorradas(ad, todo)).filter(b => ve(b.ruta)).slice(0, 300); },

    // Vuelve a una versión creando una nueva. `version` es la vigente, o null si la nota está borrada.
    async restaurar({ ruta, id, version = null }) {
      const { texto } = await boveda.version(ruta, id);
      const previo = await viva(ad, ruta);
      if ((previo?.version ?? null) !== version) falla(409, 'La nota cambió desde que abriste el historial');
      return { ruta, ...previo?.texto === texto ? { version } : await escribir(ad, { ruta, texto, base: version }, { autor, accion: 'restaurar' }) };
    },

    async buscar({ consulta, proyecto, limite = 50 }) {
      const { etiquetas, palabras } = leerConsulta(consulta);
      if (!etiquetas.length && !palabras.length) return [];
      const filas = (await ad.todos(`SELECT ruta, etiquetas FROM notas_archivos WHERE borrada = 0 AND tipo = 'nota'
        ${palabras.map(() => 'AND (instr(plano, ?) > 0 OR instr(ruta_plana, ?) > 0)').join(' ')}`, palabras.flatMap(p => [p, p])))
        .filter(f => ve(f.ruta) && enProyecto(f.ruta, proyecto) && tieneEtiquetas(JSON.parse(f.etiquetas), etiquetas))
        .sort((a, b) => puntosDeRuta(b.ruta, palabras) - puntosDeRuta(a.ruta, palabras)).slice(0, limite);
      const textos = await ad.todos('SELECT ruta, texto, plano FROM notas_archivos WHERE borrada = 0 AND ruta IN (SELECT value FROM json_each(?))',
        [JSON.stringify(filas.map(f => f.ruta))]);
      return ordenar(textos.map(t => resultado(t, palabras)), limite);
    },
  };
  return boveda;
}
