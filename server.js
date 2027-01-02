#!/usr/bin/env node
// Servidor MCP mínimo (stdio, JSON-RPC 2.0 por líneas) que expone la bitácora a Claude Code.
import { createInterface } from 'node:readline';
import { readFileSync, realpathSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { abrirAlmacen } from './almacen.js';
import { MAX_FIJADAS } from './motor.js';
import { infoProyecto, proyectoDesdeTexto } from './proyecto.js';
import { leerConfig } from './config.js';
import { herramientasNotas } from './notas/claude.js';
import { bovedaEnLinea, enLinea } from './notas/en-linea.js';
import { carpetaNotas } from './notas/local.js';
import { indexarFuente, quitarFuente, listarFuentes, reindexarTodo } from './documentos.js';

const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
const almacen = abrirAlmacen();
const { db } = almacen;
const dirActual = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const proyectoActual = infoProyecto(dirActual);
// Al arrancar se trae de la nube la lista de proyectos que viven allí; sin conexión se usa la copia local.
const registroListo = almacen.refrescarRegistro().catch(() => {});

const TIPOS = ['hecho', 'decision', 'tarea', 'nota', 'resumen', 'preferencia'];
const pProyecto = { type: 'string', description: 'Proyecto: una ruta o una identidad como "github.com/usuario/repo". Por defecto, el proyecto actual. Usa "*" para todos.' };
const avisos = a => (a.length ? `\n\n⚠ ${a.join('\n⚠ ')}` : '');
const marca = m => (m.estado ? ` (${m.estado})` : '');
const dondeVive = d => (d === 'nube' ? 'en la nube' : 'en local');

const herramientas = [
  {
    name: 'bitacora_guardar',
    description: 'Guarda una memoria duradera: un hecho del proyecto, una decisión con su motivo, una tarea pendiente, ' +
      'una preferencia del usuario o un resumen de trabajo. Escribe el texto autocontenido, para entenderlo sin la conversación.',
    inputSchema: {
      type: 'object',
      properties: {
        texto: { type: 'string', description: 'Contenido de la memoria.' },
        tipo: { type: 'string', enum: TIPOS, description: 'Clase de memoria (por defecto "nota").' },
        tags: { type: 'string', description: 'Palabras clave separadas por espacios.' },
        proyecto: pProyecto,
      },
      required: ['texto'],
    },
    run: async a => {
      const r = await almacen.guardar({ texto: a.texto, tipo: a.tipo, tags: a.tags, p: resolverProyecto(a.proyecto) ?? { id: '' } });
      return `Memoria #${r.id} guardada ${dondeVive(r.destino)}.${r.filtrado ? ' Se reemplazaron secretos por [SECRETO:…].' : ''}`;
    },
  },
  {
    name: 'bitacora_buscar',
    description: 'Busca por palabras en las memorias guardadas, en el historial de conversaciones pasadas ' +
      '(incluidas las ya compactadas) y en la documentación indexada (wikis, docs, ADRs). ' +
      'Úsala antes de suponer que algo no se sabe. Para leer un documento completo, abre su ruta.',
    inputSchema: {
      type: 'object',
      properties: {
        consulta: { type: 'string', description: 'Palabras a buscar (se ignoran tildes y mayúsculas).' },
        proyecto: pProyecto,
        limite: { type: 'number', description: 'Máximo de resultados por tabla (por defecto 10).' },
        incluir_historial: { type: 'boolean', description: 'Buscar también en conversaciones pasadas (por defecto true).' },
        incluir_documentos: { type: 'boolean', description: 'Buscar también en la documentación indexada, de todas las fuentes (por defecto true).' },
      },
      required: ['consulta'],
    },
    run: async a => {
      const incluirHistorial = a.incluir_historial ?? true;
      const incluirDocumentos = a.incluir_documentos ?? true;
      const [r, notas] = await Promise.all([
        almacen.buscar({ consulta: a.consulta, p: resolverProyecto(a.proyecto), limite: a.limite ?? 10, incluirHistorial, incluirDocumentos }),
        incluirDocumentos ? buscarNotas(a.consulta, a.limite ?? 10) : null,
      ]);
      const mem = r.memorias.map(m => `#${m.id} [${m.tipo}]${marca(m)} ${m.creado.slice(0, 10)} ${m.tags ? `(${m.tags}) ` : ''}${m.texto}`);
      const msj = r.mensajes.map(m => `${m.ts.slice(0, 16)} ${m.rol} · sesión ${m.sesion.slice(0, 8)} · ${m.proyecto}\n  ${m.fragmento}`);
      const salida = [`## Memorias (${mem.length})`, ...(mem.length ? mem : ['—'])];
      if (incluirHistorial) salida.push(`\n## Historial (${msj.length})`, ...(msj.length ? msj : ['—']));
      if (incluirDocumentos) {
        if (notas) salida.push(`\n## Notas en línea (${notas.lista.length})`, ...(notas.lista.length ? notas.lista.map(n => `${n.ruta}\n  ${n.linea}`) : ['—']));
        const docs = r.documentos.filter(d => !notas?.repetido(d.ruta)).map(d => `${d.titulo} · ${d.nombre ?? d.fuente}\n  ${d.ruta}\n  ${d.fragmento}`);
        salida.push(`\n## Documentos (${docs.length})`, ...(docs.length ? docs : ['—']));
      }
      return salida.join('\n') + avisos([...r.avisos, ...(notas?.avisos ?? [])]);
    },
  },
  {
    name: 'bitacora_recientes',
    description: 'Lista las memorias del proyecto: primero las fijadas y después las más recientes. Las archivadas solo salen con archivadas=true.',
    inputSchema: {
      type: 'object',
      properties: { proyecto: pProyecto, limite: { type: 'number', description: 'Por defecto 15.' }, archivadas: { type: 'boolean', description: 'Listar solo las archivadas.' } },
    },
    run: async a => {
      const r = await almacen.recientes({ p: resolverProyecto(a.proyecto), limite: a.limite ?? 15, archivadas: a.archivadas === true });
      const lista = r.memorias.map(m => `#${m.id} [${m.tipo}]${marca(m)} ${m.creado.slice(0, 10)} ${m.texto}`).join('\n');
      return (lista || 'Sin memorias.') + avisos(r.avisos);
    },
  },
  {
    name: 'bitacora_indexar',
    description: 'Indexa documentación en markdown (una carpeta de wiki, docs, ADRs o un archivo .md) para que bitacora_buscar la encuentre. ' +
      'La fuente queda registrada y se reindexa sola, de forma incremental, al iniciar cada sesión. La documentación siempre queda en local. ' +
      'Sin ruta: reindexa todas las fuentes y las lista. Con quitar=true: la quita del índice.',
    inputSchema: {
      type: 'object',
      properties: {
        ruta: { type: 'string', description: 'Carpeta o archivo .md (ruta absoluta o relativa al proyecto).' },
        nombre: { type: 'string', description: 'Nombre corto de la fuente, p. ej. "wiki DRP". Por defecto, el nombre de la carpeta.' },
        quitar: { type: 'boolean', description: 'Quitar la fuente y todo lo indexado de ella.' },
      },
    },
    run: a => {
      const base = proyectoActual.raiz || dirActual;
      if (a.ruta && a.quitar) {
        return quitarFuente(db, resolve(base, a.ruta)) ? 'Fuente quitada del índice.' : 'Esa fuente no estaba registrada.';
      }
      const resultados = a.ruta ? [indexarFuente(db, resolve(base, a.ruta), a.nombre)] : reindexarTodo(db);
      const cambios = resultados.map(r => r.error
        ? `✗ ${r.fuente}: ${r.error}`
        : `✓ ${r.nombre}: ${r.archivos} archivos, ${r.actualizados} indexados (${r.fragmentos} fragmentos), ${r.eliminados} quitados`);
      const fuentes = listarFuentes(db).map(f => `- ${f.nombre} · ${f.archivos} archivos, ${f.fragmentos} fragmentos · ${f.ruta}`);
      return [...cambios, '', `## Fuentes registradas (${fuentes.length})`, ...(fuentes.length ? fuentes : ['—'])].join('\n');
    },
  },
  {
    name: 'bitacora_marcar',
    description: 'Fija o archiva memorias. Una fijada se entrega siempre al abrir una sesión en su repositorio, aunque sea antigua ' +
      `(máximo ${MAX_FIJADAS} por repositorio); una archivada deja de entregarse y de listarse, pero bitacora_buscar la sigue encontrando. ` +
      'Úsala cuando el usuario lo pida, o propónselo; para algo incorrecto usa bitacora_olvidar.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: ['string', 'number'] }, description: 'Ids de las memorias, p. ej. ["n12", "n15"].' },
        accion: { type: 'string', enum: ['fijar', 'archivar', 'normal'], description: '"normal" la suelta o la desarchiva.' },
      },
      required: ['ids', 'accion'],
    },
    run: async a => {
      const acciones = { fijar: ['fijada', 'fijada'], archivar: ['archivada', 'archivada'], normal: [null, 'sin marca'] };
      if (!Object.hasOwn(acciones, a.accion)) throw new Error('La acción debe ser fijar, archivar o normal.');
      if (!Array.isArray(a.ids) || !a.ids.length || a.ids.length > 50) throw new Error('Indica entre 1 y 50 memorias.');
      const [estado, texto] = acciones[a.accion], lineas = [];
      for (const id of a.ids) {
        const r = await almacen.marcar(id, estado), m = `#${String(id).replace(/^#/, '')}`;
        lineas.push(r === 'ok' ? `Memoria ${m}: ${texto}.` : r === 'lleno' ? `Memoria ${m}: no se fijó, su repositorio ya tiene ${MAX_FIJADAS} fijadas. Suelta una primero.` : `No existe la memoria ${m}.`);
      }
      return lineas.join('\n');
    },
  },
  {
    name: 'bitacora_olvidar',
    description: 'Borra una memoria por su id (los de la nube empiezan con "n", p. ej. "n12"), cuando quedó obsoleta o era incorrecta.',
    inputSchema: { type: 'object', properties: { id: { type: ['string', 'number'] } }, required: ['id'] },
    run: async a => ((await almacen.olvidar(a.id)) ? `Memoria #${a.id} borrada.` : `No existe la memoria #${a.id}.`),
  },
  {
    name: 'bitacora_modo',
    description: 'Muestra o cambia dónde vive la bitácora de un proyecto: "local" (solo en esta máquina) o "nube" ' +
      '(compartida entre las máquinas del usuario), y si se filtran los secretos al guardar. Al cambiar de modo, las memorias ' +
      'y el historial del proyecto se mueven al nuevo lugar. Sin modo ni filtrar_secretos, solo informa. ' +
      'Pon filtrar_secretos=false SOLO si el usuario lo pide de forma explícita (p. ej. "sin filtrar secretos").',
    inputSchema: {
      type: 'object',
      properties: {
        proyecto: { ...pProyecto, description: 'Proyecto: una ruta o una identidad como "github.com/usuario/repo". Por defecto, el actual.' },
        modo: { type: 'string', enum: ['local', 'nube'] },
        filtrar_secretos: { type: 'boolean', description: 'Reemplazar secretos por [SECRETO:tipo] al guardar (por defecto true).' },
      },
    },
    run: async a => {
      const p = resolverProyecto(a.proyecto) ?? proyectoActual;
      const filtro = f => (f ? 'con filtro de secretos' : 'SIN filtro de secretos');
      if (a.modo || a.filtrar_secretos !== undefined) {
        const r = await almacen.cambiarModo(p, { modo: a.modo, filtrar_secretos: a.filtrar_secretos });
        const lineas = [`${p.id}: ${dondeVive(r.modo)}, ${filtro(r.filtrar)}.`];
        if (r.antes !== r.modo) lineas.push(`Se movieron ${r.movidos} filas (memorias e historial) de ${r.antes} a ${r.modo}.`);
        if (r.filtroActivado) lineas.push('Lo ya guardado no cambia; para filtrarlo usa `npm run limpiar-secretos` en el repo del plugin.');
        return lineas.join('\n');
      }
      const aj = almacen.ajustes(p);
      const lineas = [`${p.id}: ${dondeVive(aj.modo)}, ${filtro(aj.filtrar)} (según ${aj.origen}).`];
      if (aj.modo === 'nube' && !almacen.nube) lineas.push('⚠ La nube no está configurada en esta máquina: se guarda en local y se sube cuando lo esté.');
      lineas.push(`Modo por defecto: ${almacen.config.modo}. Historial: ${almacen.config.historial === 'local' ? 'siempre en local' : 'sigue al proyecto'}.`);
      const enNube = Object.entries(almacen.registro.nube);
      lineas.push('', `## Proyectos en la nube (${enNube.length})`, ...(enNube.length
        ? enNube.map(([id, x]) => `- ${id}${x.filtrar_secretos === false ? ' (sin filtro de secretos)' : ''}`)
        : [almacen.nube ? '—' : 'La nube no está configurada (npm run configurar).']));
      return lineas.join('\n');
    },
  },
  ...herramientasNotas({ db, config: almacen.config, base: proyectoActual.raiz || dirActual, repo: () => ({ id: proyectoActual.id, modo: almacen.ajustes(proyectoActual).modo }) }),
];

// Las notas en línea, o null si están solo en este equipo (entonces se buscan como documentación).
async function buscarNotas(consulta, limite) {
  const config = leerConfig();
  if (!enLinea(config)) return null;
  let carpeta = carpetaNotas(config);
  try { carpeta = realpathSync(carpeta); } catch {} // puede no existir
  try {
    const lista = await bovedaEnLinea(config, { espera: 8000 }).buscar({ consulta, limite });
    const rutas = new Set(lista.map(n => n.ruta));
    return { lista, avisos: [], repetido: ruta => rutas.has(relative(carpeta, ruta).replaceAll('\\', '/').normalize('NFC')) };
  } catch (e) { return { lista: [], avisos: [`Notas en línea: ${e.message}`], repetido: () => false }; }
}

// undefined = sin filtro (todos los proyectos).
function resolverProyecto(p) {
  if (p === '*') return undefined;
  return p ? proyectoDesdeTexto(p, dirActual) : proyectoActual;
}

function responder(id, result) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n'); }
function error(id, code, message) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n'); }

async function atender(msg) {
  const { id, method, params = {} } = msg;
  if (id === undefined) return; // notificaciones (p. ej. notifications/initialized): no se responden
  switch (method) {
    case 'initialize':
      return responder(id, {
        protocolVersion: params.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'bitacora', version: VERSION },
        instructions: 'Memoria persistente entre sesiones. Busca con bitacora_buscar antes de preguntar al usuario algo ' +
          'que pudo tratarse antes (también busca en la documentación indexada); guarda con bitacora_guardar las decisiones, ' +
          'hechos y preferencias que valga la pena recordar; indexa con bitacora_indexar la documentación en markdown que se consulte seguido. ' +
          'Con bitacora_modo el usuario elige si un proyecto vive en local o en la nube. ' +
          'Las notas del usuario (markdown, por proyectos) se listan y buscan con bitacora_notas, se leen con bitacora_nota_leer y se cambian con ' +
          'bitacora_nota_escribir, y los archivos .md y .csv se copian con bitacora_nota_importar. Un .csv queda como una tabla que el usuario ve y edita en la app. ' +
          'Cuando el usuario pida guardar algo en la bitácora, elige tú el formato: un dato corto va en bitacora_guardar; algo extenso (una tabla, un flujo, ' +
          'un análisis) va en una nota del proyecto, que él puede ver y editar, y además en una memoria de una línea que diga qué nota es ("Detalle en la nota [[Proyecto/Nota]]"). ' +
          'No copies el mismo contenido en los dos lados. Si falta el proyecto de notas, créalo con el nombre del repositorio, asócialo a él (bitacora_nota_organizar, "asociar"), y dile siempre dónde quedó. ' +
          'La nota BITACORA de cada proyecto se te entrega al abrir una sesión en sus repositorios: tiene lo que siempre debes saber y dónde buscar el resto. ' +
          'Si el usuario pide armarla, revisa sus memorias y notas, muéstrale un borrador de una página como máximo (hasta 4.000 caracteres) y guárdala cuando lo apruebe. ' +
          'Si pide guardar "lo que hay" de un proyecto con documentos .md, cuéntale cuántos son y pregunta si los copias completos o guardas un resumen.' +
          (almacen.ajustes(proyectoActual).modo === 'local' && enLinea(leerConfig())
            ? ' Este proyecto está marcado como local y las notas están en línea: no pases información suya a las notas sin preguntarle al usuario.' : ''),
      });
    case 'ping':
      return responder(id, {});
    case 'tools/list':
      return responder(id, { tools: herramientas.map(({ run, ...h }) => h) });
    case 'tools/call': {
      const h = herramientas.find(t => t.name === params.name);
      if (!h) return error(id, -32602, `Herramienta desconocida: ${params.name}`);
      try {
        await registroListo;
        return responder(id, { content: [{ type: 'text', text: await h.run(params.arguments || {}) }] });
      } catch (e) {
        return responder(id, { content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true });
      }
    }
    default:
      return error(id, -32601, `Método no soportado: ${method}`);
  }
}

createInterface({ input: process.stdin }).on('line', linea => {
  if (!linea.trim()) return;
  let msg;
  try { msg = JSON.parse(linea); } catch { return error(null, -32700, 'JSON inválido'); }
  for (const m of Array.isArray(msg) ? msg : [msg]) atender(m);
});
