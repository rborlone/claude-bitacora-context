// Sincroniza la carpeta de notas con la nube comparando tres versiones de cada nota: la del disco, la de la nube y la de
// la última sincronización (guardada en la base local). Así se sabe qué lado cambió y nunca se pisa un cambio.
import { hostname } from 'node:os';
import { carpetaDe, proyectoDe, sinMd } from './web/enlaces.js';

const nfc = r => r.normalize('NFC');

export function crearSincronizador({ db, boveda, nube, tieneSecretos = () => false, equipo = hostname().split('.')[0] }) {
  db.exec('CREATE TABLE IF NOT EXISTS notas_sync (raiz TEXT NOT NULL, ruta TEXT NOT NULL, version TEXT NOT NULL, PRIMARY KEY (raiz, ruta))');
  const fijar = (ruta, version) => (version
    ? db.prepare('INSERT INTO notas_sync (raiz, ruta, version) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET version = excluded.version').run(boveda.raiz, ruta, version)
    : db.prepare('DELETE FROM notas_sync WHERE raiz = ? AND ruta = ?').run(boveda.raiz, ruta));
  let visto = null;

  // Devuelve { subidas, bajadas, borradas, conflictos, avisos }, o null si nada cambió desde la última vez.
  return async function sincronizar({ confirmarBorrados = false, claude = false } = {}) {
    const huella = `${boveda.revision()}|${await nube.notasRevision()}`;
    if (huella === visto && !confirmarBorrados) return null;
    const r = { subidas: 0, bajadas: 0, borradas: 0, conflictos: [], avisos: [] };

    const excluidos = new Set(boveda.proyectosLocales().map(nfc));
    const incluida = ruta => !excluidos.has(proyectoDe(ruta));
    const enDisco = new Map(boveda.versiones().map(n => [nfc(n.ruta), n]));
    const enNube = new Map((await nube.notasLista()).map(n => [n.ruta, n]));
    const base = new Map(db.prepare('SELECT ruta, version FROM notas_sync WHERE raiz = ?').all(boveda.raiz).map(f => [f.ruta, f.version]));

    // Si faltan casi todas las notas, lo más probable es que la carpeta no esté disponible: no se borra nada en la nube.
    const conocidas = [...base.keys()].filter(incluida);
    const faltan = conocidas.filter(x => !enDisco.has(x) && enNube.get(x) && !enNube.get(x).borrada);
    const frenar = !confirmarBorrados && faltan.length > 0 && (faltan.length === conocidas.length || (faltan.length > 20 && faltan.length > conocidas.length / 2));
    if (frenar) r.avisos.push(`Faltan ${faltan.length} de ${conocidas.length} notas en la carpeta. No se borraron en la nube; si fue a propósito: npm run notas -- --confirmar-borrados`);

    const sinPermiso = new Map(); // proyecto → cuántas notas
    async function subir(ruta, disco, baseNube) {
      const { texto, version } = boveda.leerTexto(disco.ruta);
      if (tieneSecretos(texto)) { r.avisos.push(`${ruta}: no se subió porque parece tener una contraseña o clave`); return; }
      fijar(ruta, (await nube.notasEscribir({ ruta, texto, base: baseNube, equipo, claude })).version);
      r.subidas++;
      return version;
    }
    async function bajar(ruta, disco) {
      const n = await nube.notasLeer({ ruta });
      if (!n) return; // la borraron recién: se ve en la próxima pasada
      boveda.reemplazar({ ruta: disco?.ruta ?? ruta, texto: n.texto, version: disco?.version ?? null });
      fijar(ruta, n.version);
      r.bajadas++;
    }

    async function resolver(ruta) {
      const disco = enDisco.get(ruta), remota = enNube.get(ruta), b = base.get(ruta);
      const enLinea = remota && !remota.borrada ? remota.version : null;
      if (disco?.ilegible) { r.avisos.push(`${ruta}: no está en UTF-8 y no se sincroniza`); return; }
      if (!disco && !enLinea) { if (b) fijar(ruta, null); return; }
      if (disco?.version === enLinea) { if (b !== enLinea) fijar(ruta, enLinea); return; }

      if (!disco) {
        if (b !== enLinea) return bajar(ruta); // nueva en la nube, o editada allá y borrada aquí: gana la edición
        if (frenar) return;
        if (boveda.existe(ruta)) return; // la creó otro proceso de este equipo mientras se revisaba
        await nube.notasBorrar({ ruta, base: enLinea, equipo, claude });
        fijar(ruta, null);
        r.borradas++;
        return;
      }
      if (!enLinea) {
        if (remota?.borrada && b === disco.version) { // borrada en la nube y sin cambios aquí
          boveda.borrar({ ruta: disco.ruta });
          boveda.quitarVacias(carpetaDe(disco.ruta));
          fijar(ruta, null);
          r.borradas++;
          return;
        }
        return void await subir(ruta, disco, null);
      }
      if (b === enLinea) return void await subir(ruta, disco, enLinea);
      if (b === disco.version) return bajar(ruta, disco);

      // Cambió en los dos lados: la de la nube queda con el nombre original y la de este equipo, como copia.
      const { texto } = boveda.leerTexto(disco.ruta);
      const hora = new Date().toLocaleString('sv').replace(/[ :]/g, '-');
      const copia = `${sinMd(disco.ruta)} (conflicto ${equipo.replace(/[^\p{L}\p{N}_-]/gu, '')} ${hora}).md`;
      boveda.reemplazar({ ruta: copia, texto, version: null });
      await bajar(ruta, disco);
      r.conflictos.push(copia); // sube en la próxima pasada
    }

    const rutas = [...new Set([...enDisco.keys(), ...enNube.keys(), ...base.keys()])].filter(incluida);
    // Los borrados van primero: al cambiar solo mayúsculas, el nombre viejo y el nuevo son el mismo archivo en macOS.
    const orden = x => (enNube.get(x)?.borrada || !enDisco.has(x) ? 0 : 1);
    for (const ruta of rutas.sort((a, b2) => orden(a) - orden(b2) || (enNube.get(a)?.borrada ? 0 : 1) - (enNube.get(b2)?.borrada ? 0 : 1))) {
      try { await resolver(ruta); }
      catch (e) {
        if (e.red || e.estado === 401) throw e;
        if (e.estado === 403) { sinPermiso.set(proyectoDe(ruta), (sinPermiso.get(proyectoDe(ruta)) ?? 0) + 1); continue; }
        r.avisos.push(`${ruta}: ${e.message}`);
      }
    }
    for (const [p, n] of sinPermiso) r.avisos.push(`${p || 'Notas sueltas'}: ${n === 1 ? '1 cambio no se subió' : `${n} cambios no se subieron`} porque no tienes acceso a eso en línea`);
    // Solo se omite la próxima revisión si esta no cambió nada: si bajó una nota y la borran enseguida, la carpeta vuelve
    // a tener la misma huella de antes.
    const cambio = r.subidas || r.bajadas || r.borradas || r.conflictos.length;
    const pendiente = r.avisos.some(a => !/no se subi|UTF-8|Faltan/.test(a));
    visto = cambio || pendiente ? null : huella;
    return r;
  };
}
