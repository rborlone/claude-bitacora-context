// Roles de la app en línea. Un proyecto es una carpeta de primer nivel.
// - Administrador general: todo, incluidas las notas sueltas, los proyectos y los permisos. El de la variable ADMIN es fijo.
// - Administrador de un proyecto ('admin'): edita sus notas y agrega o quita editores en él.
// - Editor de un proyecto ('editor'): crea, edita, mueve y borra notas dentro de él.
// Quien no es administrador general no ve nada de los demás proyectos, ni siquiera si una nota existe.
import { falla, validarRuta } from '../notas/comun.js';
import { OPERACIONES_NOTAS, bovedaD1, llamarBoveda } from '../notas/notas-d1.js';
import { proyectoDe } from '../notas/web/enlaces.js';
import { moverRepos, olvidarRepos } from './memorias.js';

export const ESQUEMA_ACCESO = [
  `CREATE TABLE IF NOT EXISTS personas (
    correo TEXT PRIMARY KEY, general INTEGER NOT NULL DEFAULT 0, sub TEXT, creada TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS permisos (
    correo TEXT NOT NULL, proyecto TEXT NOT NULL, rol TEXT NOT NULL CHECK (rol IN ('admin', 'editor')), PRIMARY KEY (correo, proyecto))`,
  'CREATE INDEX IF NOT EXISTS permisos_proyecto ON permisos (proyecto)',
  'CREATE TABLE IF NOT EXISTS sesiones (hash TEXT PRIMARY KEY, correo TEXT NOT NULL, vence INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS sesiones_correo ON sesiones (correo)',
];

const esFijo = (env, correo) => correo === env.ADMIN.trim().toLowerCase();

export async function cargarPersona(ad, env, correo) {
  const filas = await ad.todos(`SELECT p.general, m.proyecto, m.rol FROM (SELECT ? AS correo) c
    LEFT JOIN personas p ON p.correo = c.correo LEFT JOIN permisos m ON m.correo = c.correo`, [correo]);
  return {
    correo, fijo: esFijo(env, correo), general: esFijo(env, correo) || !!filas[0]?.general,
    roles: Object.fromEntries(filas.filter(f => f.proyecto).map(f => [f.proyecto, f.rol])),
  };
}
export const puedeEntrar = p => !!p && (p.general || Object.keys(p.roles).length > 0);
const administra = (p, proyecto) => p.general || (Object.hasOwn(p.roles, proyecto) && p.roles[proyecto] === 'admin');

const NEGADO = 'No tienes permiso para hacer eso en este proyecto';
const nfc = r => (typeof r === 'string' ? r.normalize('NFC') : r);

const veDe = persona => ruta => persona.general || (ruta.includes('/') && Object.hasOwn(persona.roles, proyectoDe(ruta)));
const exigirDe = ve => ruta => { validarRuta(ruta); if (!ve(ruta)) falla(403, NEGADO); return ruta; };

// Las operaciones de sincronización para un equipo conectado con una llave personal (tokens.js). La autoría la pone el servidor.
export function equipoPara(ad, persona) {
  const ve = veDe(persona), exigir = exigirDe(ve), o = OPERACIONES_NOTAS;
  const autor = claude => (claude === true ? `claude:${persona.correo}` : persona.correo);
  return {
    notasRevision: async () => `${await o.notasRevision(ad)}|${huella(persona)}`,
    notasLista: async a => (await o.notasLista(ad, a)).filter(n => ve(n.ruta)),
    notasLeer: a => o.notasLeer(ad, { ruta: exigir(nfc(a.ruta)) }),
    notasEscribir: a => o.notasEscribir(ad, { ruta: exigir(nfc(a.ruta)), texto: a.texto, base: a.base ?? null }, autor(a.claude)),
    notasBorrar: a => o.notasBorrar(ad, { ruta: exigir(nfc(a.ruta)), base: a.base }, autor(a.claude)),
    notasBoveda: a => llamarBoveda(bovedaPara(ad, persona, autor(a.claude)), a),
  };
}

// Las operaciones sobre notas, limitadas a lo que la persona puede ver y tocar.
export function bovedaPara(ad, persona, autor = persona.correo) {
  const ve = veDe(persona);
  const b = bovedaD1(ad, { ve, autor, todo: persona.general });
  // La respuesta es la misma exista o no la nota, para no revelar nada de otros proyectos. Lo que está en la raíz
  // (los proyectos mismos y las notas sueltas) es solo del administrador general.
  const exigir = exigirDe(ve);
  const olvidarPermisos = proyecto => ({ sql: 'DELETE FROM permisos WHERE proyecto = ?', args: [proyecto] });
  return {
    async arbol() {
      const a = await b.arbol();
      const { correo, general, fijo, roles } = persona;
      return { ...a, rev: `${a.rev}|${huella(persona)}`, enLinea: true, yo: { correo, general, administra: Object.keys(roles).filter(p => roles[p] === 'admin'), ...(fijo && { memorias: true }) } };
    },
    async revision() { return `${await b.revision()}|${huella(persona)}`; },
    leer: ruta => b.leer(exigir(nfc(ruta))),
    grafo: () => b.grafo(),
    buscar: c => b.buscar(c),
    historial: ruta => b.historial(exigir(nfc(ruta))),
    version: (ruta, id) => b.version(exigir(nfc(ruta)), id),
    borradas: () => b.borradas(),
    restaurar: c => b.restaurar({ ...c, ruta: exigir(nfc(c.ruta)) }),
    guardar: c => b.guardar({ ...c, ruta: exigir(nfc(c.ruta)) }),
    crear: c => b.crear({ ...c, ruta: exigir(nfc(c.ruta)) }),
    crearCarpeta: c => b.crearCarpeta({ ruta: exigir(nfc(c.ruta)) }),
    async crearProyecto({ nombre }) {
      if (!persona.general) falla(403, 'Solo un administrador general puede crear proyectos');
      const r = await b.crearProyecto({ nombre: nfc(nombre) });
      await ad.lote([olvidarPermisos(r.nombre), olvidarRepos(r.nombre)]); // por si quedaban de un proyecto anterior con el mismo nombre
      return r;
    },
    mover(c) {
      const desde = exigir(nfc(c.desde)), hacia = exigir(nfc(c.hacia));
      if (desde.includes('/')) return b.mover({ desde, hacia });
      // Al renombrar un proyecto, sus permisos se van con él, en la misma transacción.
      return b.mover({ desde, hacia, ademas: [
        ...(hacia.includes('/') ? [] : [olvidarPermisos(hacia), { sql: 'UPDATE permisos SET proyecto = ? WHERE proyecto = ?', args: [hacia, desde] }, olvidarRepos(hacia), moverRepos(desde, hacia)]),
        olvidarPermisos(desde), olvidarRepos(desde),
      ] });
    },
    async borrar(c) {
      const ruta = exigir(nfc(c.ruta));
      const r = await b.borrar({ ruta });
      if (!ruta.includes('/')) await ad.lote([olvidarPermisos(ruta), olvidarRepos(ruta)]);
      return r;
    },
  };
}
// Cambia cuando cambian los permisos, para que la app abierta se actualice sola.
const huella = p => JSON.stringify([p.general, Object.entries(p.roles).sort()]);

// Administración de personas y permisos.
export function personasPara(ad, env, yo) {
  const validarCorreo = c => {
    const correo = String(c ?? '').trim().toLowerCase();
    if (correo.length > 254 || !/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(correo)) falla(400, 'El correo no es válido');
    return correo;
  };
  const soloGeneral = () => { if (!yo.general) falla(403, 'Solo un administrador general puede hacer eso'); };
  const ahora = () => new Date().toISOString();
  // Quien se queda sin ningún permiso sale de la lista y pierde sus sesiones y llaves.
  const limpiar = correo => [
    { sql: 'DELETE FROM personas WHERE correo = ? AND general = 0 AND NOT EXISTS (SELECT 1 FROM permisos WHERE permisos.correo = personas.correo)', args: [correo] },
    ...(esFijo(env, correo) ? [] : ['sesiones', 'tokens'].map(t => ({
      sql: `DELETE FROM ${t} WHERE correo = ? AND NOT EXISTS (SELECT 1 FROM personas WHERE personas.correo = ${t}.correo)`, args: [correo],
    }))),
  ];

  return {
    async listar() {
      const [personas, permisos, arbol] = await Promise.all([
        ad.todos('SELECT correo, general FROM personas ORDER BY correo'),
        ad.todos('SELECT correo, proyecto, rol FROM permisos ORDER BY proyecto'), bovedaPara(ad, yo).arbol(),
      ]);
      const proyectos = arbol.carpetas.filter(c => !c.includes('/') && administra(yo, c)).sort((a, b) => a.localeCompare(b, 'es'));
      if (!yo.general && !arbol.yo.administra.length) falla(403, 'No administras ningún proyecto');
      const lista = new Map();
      const de = correo => { if (!lista.has(correo)) lista.set(correo, { correo, general: false, fijo: false, permisos: [] }); return lista.get(correo); };
      if (yo.general) {
        Object.assign(de(env.ADMIN.trim().toLowerCase()), { general: true, fijo: true });
        for (const p of personas) if (p.general) de(p.correo).general = true;
      }
      for (const { correo, proyecto, rol } of permisos) {
        if (administra(yo, proyecto)) de(correo).permisos.push({ proyecto, rol, existe: proyectos.includes(proyecto), puedeQuitar: yo.general || rol === 'editor' });
      }
      return { proyectos, personas: [...lista.values()] };
    },

    // rol: 'admin', 'editor' o null para quitarlo.
    async permiso({ correo: c, proyecto: pr, rol }) {
      const correo = validarCorreo(c), proyecto = nfc(pr);
      if (typeof proyecto !== 'string' || !administra(yo, proyecto)) falla(403, NEGADO);
      if (![null, 'admin', 'editor'].includes(rol)) falla(400, 'El rol no es válido');
      const [previo] = await ad.todos('SELECT rol FROM permisos WHERE correo = ? AND proyecto = ?', [correo, proyecto]);
      if (!yo.general && (rol === 'admin' || previo?.rol === 'admin')) falla(403, 'Solo un administrador general puede nombrar o quitar administradores de proyecto');
      if (rol === null) {
        await ad.lote([
          // La condición sobre el rol cubre el caso de que lo hayan nombrado administrador en este instante.
          { sql: `DELETE FROM permisos WHERE correo = ? AND proyecto = ? ${yo.general ? '' : "AND rol = 'editor'"}`, args: [correo, proyecto] },
          ...limpiar(correo),
        ]);
        return { correo };
      }
      if (!(await bovedaPara(ad, yo).arbol()).carpetas.includes(proyecto)) falla(404, `No existe el proyecto: ${proyecto}`);
      await ad.lote([
        { sql: 'INSERT INTO personas (correo, creada) VALUES (?, ?) ON CONFLICT (correo) DO NOTHING', args: [correo, ahora()] },
        { sql: `INSERT INTO permisos (correo, proyecto, rol) VALUES (?, ?, ?) ON CONFLICT (correo, proyecto) DO UPDATE SET rol = excluded.rol
            ${yo.general ? '' : "WHERE permisos.rol = 'editor'"}`, args: [correo, proyecto, rol] },
      ]);
      return { correo };
    },

    async general({ correo: c, general }) {
      soloGeneral();
      const correo = validarCorreo(c);
      if (typeof general !== 'boolean') falla(400, 'Falta indicar si es administrador general');
      if (esFijo(env, correo)) falla(400, 'Ese administrador general es fijo');
      if (correo === yo.correo) falla(400, 'No puedes quitarte a ti mismo; pídeselo a otro administrador general');
      await ad.lote([
        { sql: `INSERT INTO personas (correo, general, creada) VALUES (?, ?, ?) ON CONFLICT (correo) DO UPDATE SET general = excluded.general`,
          args: [correo, general ? 1 : 0, ahora()] },
        ...limpiar(correo),
      ]);
      return { correo };
    },

    async quitar({ correo: c }) {
      soloGeneral();
      const correo = validarCorreo(c);
      if (esFijo(env, correo) || correo === yo.correo) falla(400, 'No se puede quitar a esa persona');
      await ad.lote(['permisos', 'sesiones', 'tokens', 'personas'].map(t => ({ sql: `DELETE FROM ${t} WHERE correo = ?`, args: [correo] })));
      return { correo };
    },
  };
}
