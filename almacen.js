// Decide, proyecto por proyecto, si las memorias y el historial viven en la base local o en la nube, y aplica el
// filtro de secretos. La documentación indexada es siempre local.
//
// Modo y filtro de un proyecto, de mayor a menor prioridad:
//   1. .bitacora.json en la raíz del repo: { "modo": "local" | "nube", "filtrar_secretos": true | false }
//   2. El registro de proyectos: los que están en la nube se guardan en D1 (compartido por todas las máquinas) y se copian
//      a ~/.bitacora/proyectos.json; los ajustes de proyectos locales quedan solo en ese archivo.
//   3. El modo por defecto de config.json ("local") y el filtro activado.
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { abrir, adaptador, buscarDocumentos } from './db.js';
import { leerConfig, leerJson, escribirJson, RUTA_REGISTRO } from './config.js';
import { operaciones } from './motor.js';
import { clienteNube } from './nube.js';
import { filtrarSecretos } from './secretos.js';
import { existsSync } from 'node:fs';
import { normalizarIdLegado, rutaDeId } from './proyecto.js';

// Filas por envío a la nube: 20 sentencias, dentro del límite de consultas por invocación de D1 en el plan gratuito.
const FILAS_POR_ENVIO = 320;

export function abrirAlmacen({ db = abrir(), config = leerConfig(), nube, rutaRegistro = RUTA_REGISTRO, opcionesNube = {} } = {}) {
  const local = operaciones(adaptador(db));
  if (nube === undefined) nube = config.url && config.token ? clienteNube({ ...config, ...opcionesNube }) : null;
  const registro = { nube: {}, local: {}, ...leerJson(rutaRegistro) };
  const guardarRegistro = () => escribirJson(rutaRegistro, registro);
  const tienda = nombre => (nombre === 'nube' ? nube : local);
  const tablasNube = config.historial === 'local' ? ['memorias'] : ['memorias', 'mensajes'];

  function ajustes(p) {
    let modo = config.modo, filtrar = true, origen = 'por defecto';
    const enRegistro = registro.nube[p.id] ? 'nube' : registro.local[p.id] ? 'local' : null;
    if (enRegistro) {
      modo = enRegistro;
      filtrar = registro[enRegistro][p.id].filtrar_secretos !== false;
      origen = 'registro';
    }
    const archivo = p.raiz ? leerJson(join(p.raiz, '.bitacora.json')) : null;
    const fijaModo = archivo?.modo === 'local' || archivo?.modo === 'nube';
    const fijaFiltro = typeof archivo?.filtrar_secretos === 'boolean';
    if (fijaModo) { modo = archivo.modo; origen = '.bitacora.json'; }
    if (fijaFiltro) filtrar = archivo.filtrar_secretos;
    return { modo, filtrar, origen, fijaModo, fijaFiltro };
  }
  // Si el proyecto es de la nube pero esta máquina no la tiene configurada, se guarda en local y se sube después.
  const destino = p => (ajustes(p).modo === 'nube' && nube ? 'nube' : 'local');
  const destinoHistorial = p => (config.historial === 'local' ? 'local' : destino(p));

  // Los ids de la nube llevan el prefijo "n" para no confundirlos con los locales.
  const conPrefijo = (nombre, filas) => (nombre === 'nube' ? filas.map(f => ({ ...f, id: `n${f.id}` })) : filas);

  async function buscar({ consulta, p, limite = 10, incluirHistorial = true, incluirDocumentos = true }) {
    const avisos = [];
    const tareas = new Map();
    if (p) {
      tareas.set(destino(p), { memorias: true, mensajes: false });
      if (incluirHistorial) {
        const h = destinoHistorial(p);
        tareas.set(h, { memorias: tareas.get(h)?.memorias ?? false, mensajes: true });
      }
    } else {
      for (const n of nube ? ['local', 'nube'] : ['local']) tareas.set(n, { memorias: true, mensajes: incluirHistorial });
    }
    const partes = await Promise.all([...tareas].map(async ([n, t]) => {
      try {
        const r = await tienda(n).buscar({ consulta, proyecto: p?.id, limite, incluirHistorial: t.mensajes });
        return { memorias: t.memorias ? conPrefijo(n, r.memorias) : [], mensajes: t.mensajes ? conPrefijo(n, r.mensajes) : [] };
      } catch (e) {
        avisos.push(e.message);
        return { memorias: [], mensajes: [] };
      }
    }));
    const alFinal = x => x.estado === 'archivada';
    const juntar = clave => partes.flatMap(x => x[clave]).sort((a, b) => alFinal(a) - alFinal(b) || a.rango - b.rango).slice(0, limite);
    return {
      memorias: juntar('memorias'),
      mensajes: juntar('mensajes'),
      documentos: incluirDocumentos ? buscarDocumentos(db, { consulta, limite }) : [],
      avisos,
    };
  }

  async function recientes({ p, limite = 15, archivadas = false }) {
    const nombres = p ? [destino(p)] : nube ? ['local', 'nube'] : ['local'];
    const avisos = [];
    const partes = await Promise.all(nombres.map(async n => {
      try { return conPrefijo(n, await tienda(n).recientes({ proyecto: p?.id, limite, archivadas })); }
      catch (e) { avisos.push(e.message); return []; }
    }));
    return { memorias: partes.flat().sort((a, b) => (b.estado === 'fijada') - (a.estado === 'fijada') || b.creado.localeCompare(a.creado)).slice(0, limite), avisos };
  }

  async function guardar({ texto, tipo = 'nota', tags = '', p }) {
    const { filtrar } = ajustes(p);
    const limpio = filtrar ? filtrarSecretos(texto) : texto;
    const n = destino(p);
    const id = await tienda(n).guardar({
      clave: randomUUID(), proyecto: p.id, tipo, creado: new Date().toISOString(),
      tags: filtrar ? filtrarSecretos(tags) : tags, texto: limpio,
    });
    return { id: n === 'nube' ? `n${id}` : id, destino: n, filtrado: limpio !== texto };
  }

  // estado: 'fijada', 'archivada' o null. Devuelve 'ok', 'no existe' o 'lleno'.
  async function marcar(id, estado) {
    const s = String(id).replace(/^#/, '');
    return s.startsWith('n') ? nube ? nube.marcarMemoria({ id: s.slice(1), estado }) : 'no existe' : local.marcarMemoria({ id: s, estado });
  }

  async function olvidar(id) {
    const s = String(id);
    return s.startsWith('n') ? nube ? nube.olvidar({ id: s.slice(1) }) : 0 : local.olvidar({ id: s });
  }

  // Mensajes del historial: [{ clave, p, sesion, rol, ts, texto }]. Primero la nube: si falla, no se guarda nada y la
  // próxima importación lo reintenta (las claves evitan duplicados).
  async function agregarMensajes(mensajes) {
    const porDestino = { local: [], nube: [] };
    const cache = new Map();
    for (const { p, ...m } of mensajes) {
      if (!cache.has(p.id)) cache.set(p.id, { filtrar: ajustes(p).filtrar, destino: destinoHistorial(p) });
      const c = cache.get(p.id);
      porDestino[c.destino].push({ ...m, proyecto: p.id, texto: c.filtrar ? filtrarSecretos(m.texto) : m.texto });
    }
    let n = 0;
    for (let i = 0; i < porDestino.nube.length; i += FILAS_POR_ENVIO) {
      n += await nube.insertar({ tabla: 'mensajes', filas: porDestino.nube.slice(i, i + FILAS_POR_ENVIO) });
    }
    return n + await local.insertar({ tabla: 'mensajes', filas: porDestino.local });
  }

  // Copia las filas de un proyecto de una base a la otra y después las borra del origen. Si se corta a medias,
  // repetirlo es seguro: las claves evitan duplicados.
  async function mover(desde, hacia, proyecto, { filtrar, tablas }) {
    const origen = tienda(desde), dest = tienda(hacia);
    let total = 0;
    for (const tabla of tablas) {
      for (let despues = 0; ;) {
        const filas = await origen.exportar({ tabla, proyecto, despues, limite: FILAS_POR_ENVIO });
        if (!filas.length) break;
        despues = filas.at(-1).id;
        total += filas.length;
        await dest.insertar({
          tabla,
          filas: filas.map(({ id, ...f }) => (filtrar
            ? { ...f, texto: filtrarSecretos(f.texto), ...(f.tags !== undefined && { tags: filtrarSecretos(f.tags) }) }
            : f)),
        });
      }
    }
    await origen.borrarProyecto({ proyecto, tablas });
    return total;
  }

  async function cambiarModo(p, { modo, filtrar_secretos }) {
    const a = ajustes(p);
    if (modo && a.fijaModo && modo !== a.modo) {
      throw new Error(`El .bitacora.json de ${p.raiz} fija el modo "${a.modo}"; cámbialo ahí.`);
    }
    if (filtrar_secretos !== undefined && a.fijaFiltro && filtrar_secretos !== a.filtrar) {
      throw new Error(`El .bitacora.json de ${p.raiz} fija filtrar_secretos en ${a.filtrar}; cámbialo ahí.`);
    }
    const nuevo = modo || a.modo;
    const filtrar = filtrar_secretos ?? a.filtrar;
    if (nuevo === 'nube' && !nube) throw new Error('La nube no está configurada: ejecuta `npm run configurar` en el repo del plugin.');

    let movidos = 0;
    if (nuevo === 'nube') {
      await nube.marcarProyecto({ id: p.id, filtrar_secretos: filtrar });
      registro.nube[p.id] = { filtrar_secretos: filtrar };
      delete registro.local[p.id];
      guardarRegistro();
      movidos = await mover('local', 'nube', p.id, { filtrar, tablas: tablasNube });
    } else {
      if (nube && (a.modo === 'nube' || registro.nube[p.id])) {
        movidos = await mover('nube', 'local', p.id, { filtrar, tablas: tablasNube });
        await nube.desmarcarProyecto({ id: p.id });
      }
      registro.local[p.id] = { filtrar_secretos: filtrar };
      delete registro.nube[p.id];
      guardarRegistro();
    }
    return { antes: a.modo, modo: nuevo, filtrar, filtroActivado: filtrar && !a.filtrar, movidos };
  }

  // Trae de la nube la lista de proyectos que viven allí. Sin conexión, se sigue usando la copia local.
  async function refrescarRegistro() {
    if (!nube) return false;
    const lista = await nube.listarProyectos();
    registro.nube = Object.fromEntries(lista.map(x => [x.id, { filtrar_secretos: x.filtrar_secretos }]));
    for (const id in registro.nube) delete registro.local[id];
    registro.sincronizado = new Date().toISOString();
    guardarRegistro();
    return true;
  }

  // Sube lo que quedó en local de proyectos que viven en la nube (por el registro o por el modo por defecto): lo guardado
  // antes de marcarlos en otra máquina, mientras esta máquina no tenía la nube configurada o antes de pasar a modo nube.
  async function migrarPendientes() {
    if (!nube) return 0;
    let n = 0;
    for (const id of await local.proyectosConDatos()) {
      const ruta = rutaDeId(id);
      const a = ajustes({ id, raiz: ruta && existsSync(ruta) ? ruta : '' });
      if (a.modo !== 'nube') continue;
      if (id && !registro.nube[id]) {
        await nube.marcarProyecto({ id, filtrar_secretos: a.filtrar });
        registro.nube[id] = { filtrar_secretos: a.filtrar };
        delete registro.local[id];
        guardarRegistro();
      }
      n += await mover('local', 'nube', id, { filtrar: a.filtrar, tablas: tablasNube });
    }
    return n;
  }

  // Pasa las identidades de versiones anteriores (/Users/u/x, /home/u/x) a ~/x en la base local, en la nube y en el
  // registro, para que el mismo proyecto coincida en todas las máquinas. Devuelve [{ desde, hacia, filas }].
  async function normalizarIdentidades() {
    const cambios = [];
    const renombrar = async (nombre, ids) => {
      for (const desde of new Set(ids)) {
        const hacia = normalizarIdLegado(desde);
        if (hacia !== desde) cambios.push({ donde: nombre, desde, hacia, filas: await tienda(nombre).renombrarProyecto({ desde, hacia }) });
      }
    };
    await renombrar('local', await local.proyectosConDatos());
    if (nube) await renombrar('nube', [...await nube.proyectosConDatos(), ...(await nube.listarProyectos()).map(x => x.id)]);
    let tocado = false;
    for (const lado of ['nube', 'local']) {
      for (const desde of Object.keys(registro[lado])) {
        const hacia = normalizarIdLegado(desde);
        if (hacia === desde) continue;
        const f = registro[lado][desde].filtrar_secretos !== false && registro[lado][hacia]?.filtrar_secretos !== false;
        registro[lado][hacia] = { filtrar_secretos: f };
        delete registro[lado][desde];
        tocado = true;
      }
    }
    if (tocado) guardarRegistro();
    return cambios;
  }

  return {
    db, config, nube, registro, ajustes, destino,
    buscar, recientes, guardar, marcar, olvidar, agregarMensajes, cambiarModo, refrescarRegistro, migrarPendientes, normalizarIdentidades,
  };
}
