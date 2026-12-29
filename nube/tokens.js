// Llaves personales: conectan el Claude y la carpeta de un equipo a las notas, con los permisos vigentes de la persona que las
// creó. Se crean con la sesión abierta y se muestran una vez; en la base queda solo su hash.
import { falla } from '../notas/comun.js';
import { cargarPersona, puedeEntrar } from './permisos.js';

export const ESQUEMA_TOKENS = [
  `CREATE TABLE IF NOT EXISTS tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT, hash TEXT NOT NULL UNIQUE, correo TEXT NOT NULL, nombre TEXT NOT NULL, creado INTEGER NOT NULL, usado INTEGER)`,
  'CREATE INDEX IF NOT EXISTS tokens_correo ON tokens (correo)',
];
const DIA = 86400_000, DIAS_SIN_USO = 90, MAXIMO = 20;
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const huella = async t => b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))));

export function tokensDe(ad, persona, ahora = Date.now()) {
  const vigentes = () => ad.todos('SELECT id, nombre, creado, usado FROM tokens WHERE correo = ? AND COALESCE(usado, creado) > ? ORDER BY id DESC',
    [persona.correo, ahora - DIAS_SIN_USO * DIA]);
  return {
    listar: vigentes,
    async crear({ nombre }) {
      const limpio = String(nombre ?? '').trim().slice(0, 60);
      if (!limpio) falla(400, 'Falta el nombre del computador');
      if ((await vigentes()).length >= MAXIMO) falla(400, `Tienes ${MAXIMO} llaves. Anula alguna que no uses`);
      const token = `bn_${b64url(crypto.getRandomValues(new Uint8Array(32)))}`;
      await ad.lote([
        { sql: 'DELETE FROM tokens WHERE COALESCE(usado, creado) <= ?', args: [ahora - DIAS_SIN_USO * DIA] },
        { sql: 'INSERT INTO tokens (hash, correo, nombre, creado) VALUES (?, ?, ?, ?)', args: [await huella(token), persona.correo, limpio, ahora] },
      ]);
      return { token };
    },
    async anular({ id }) {
      await ad.lote([{ sql: 'DELETE FROM tokens WHERE id = ? AND correo = ?', args: [Number(id) || 0, persona.correo] }]);
      return {};
    },
  };
}

// La persona dueña de la llave de la petición, con sus permisos vigentes, o null.
export async function quienConecta(req, env, ad, ahora = Date.now()) {
  const token = /^Bearer (bn_[\w-]{43})$/.exec(req.headers.get('authorization') || '')?.[1];
  if (!token) return null;
  const [t] = await ad.todos('SELECT id, correo, creado, usado FROM tokens WHERE hash = ?', [await huella(token)]);
  if (!t || (t.usado ?? t.creado) <= ahora - DIAS_SIN_USO * DIA) return null;
  const persona = await cargarPersona(ad, env, t.correo);
  if (!puedeEntrar(persona)) return null;
  if (ahora - (t.usado ?? 0) > 3600_000) await ad.lote([{ sql: 'UPDATE tokens SET usado = ? WHERE id = ?', args: [ahora, t.id] }]);
  return persona;
}
