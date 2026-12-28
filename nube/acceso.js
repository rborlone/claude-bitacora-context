// Login con Google (OpenID Connect, código de autorización con PKCE) y sesiones de la app en línea.
// La sesión es un valor al azar en una cookie; en la base queda solo su hash. Los permisos se leen en cada petición, así
// que quitar a alguien tiene efecto de inmediato.
import { cargarPersona, puedeEntrar } from './permisos.js';

const DIAS = 7;
const COOKIE = '__Host-sesion', COOKIE_ENTRADA = '__Host-entrada';
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const azar = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
const sha256 = async t => b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))));
const galleta = (nombre, valor, segundos) => `${nombre}=${valor}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${segundos}`;
function leerGalleta(req, nombre) {
  for (const p of (req.headers.get('cookie') || '').split(';')) {
    const i = p.indexOf('=');
    if (p.slice(0, i).trim() === nombre) return p.slice(i + 1).trim();
  }
  return '';
}

export const configurado = env => !!(env.GOOGLE_ID && env.GOOGLE_SECRETO && env.ADMIN);

// Paso 1: enviar a la persona a Google. Lo necesario para comprobar la vuelta queda en una cookie de 10 minutos.
export async function irAGoogle(req, env) {
  const [estado, nonce, verificador] = [azar(), azar(), azar()];
  const destino = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  destino.search = new URLSearchParams({
    client_id: env.GOOGLE_ID, redirect_uri: `${new URL(req.url).origin}/entrar/google`, response_type: 'code', scope: 'openid email',
    state: estado, nonce, code_challenge: await sha256(verificador), code_challenge_method: 'S256', prompt: 'select_account',
  });
  return new Response(null, { status: 302, headers: { location: destino.href, 'cache-control': 'no-store', 'set-cookie': galleta(COOKIE_ENTRADA, [estado, nonce, verificador].join('.'), 600) } });
}

// Paso 2: la vuelta de Google. Devuelve { galletas } si entra, o { error, correo? }.
export async function volverDeGoogle(req, env, ad, ahora = Date.now()) {
  const q = new URL(req.url).searchParams;
  const [estado, nonce, verificador] = leerGalleta(req, COOKIE_ENTRADA).split('.');
  if (!estado || !verificador || q.get('state') !== estado) return { error: 'El inicio de sesión venció o no se pudo comprobar. Inténtalo de nuevo.' };
  if (!q.get('code')) return { error: 'No se completó el inicio de sesión con Google.' };

  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: q.get('code'), client_id: env.GOOGLE_ID, client_secret: env.GOOGLE_SECRETO, code_verifier: verificador,
      redirect_uri: `${new URL(req.url).origin}/entrar/google`, grant_type: 'authorization_code',
    }),
  });
  if (!r.ok) {
    console.error('Google rechazó el código:', r.status, (await r.json().catch(() => ({}))).error);
    return { error: 'Google no aceptó el inicio de sesión. Inténtalo de nuevo.' };
  }
  // El token llega directo de Google por HTTPS, así que su origen ya está garantizado; se revisa que sea para esta app,
  // para este intento y que el correo esté verificado.
  let d;
  try {
    const cuerpo = (await r.json()).id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    d = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(cuerpo), c => c.charCodeAt(0))));
  } catch { return { error: 'La respuesta de Google no se entendió.' }; }
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(d.iss) || d.aud !== env.GOOGLE_ID || !nonce || d.nonce !== nonce
    || !(d.exp > ahora / 1000) || !d.sub || typeof d.email !== 'string') return { error: 'La respuesta de Google no es válida.' };
  if (d.email_verified !== true) return { error: 'Google no ha verificado ese correo.' };

  const correo = d.email.toLowerCase();
  const persona = await cargarPersona(ad, env, correo);
  if (!puedeEntrar(persona)) return { error: 'Tu cuenta no tiene acceso. Pídeselo a quien administra las notas.', correo };
  // El correo queda unido a la cuenta de Google con que se entró la primera vez: si el correo pasara a otra persona, no hereda el acceso.
  const [{ filas }] = await ad.lote([{
    sql: `INSERT INTO personas (correo, sub, creada) VALUES (?, ?, ?)
      ON CONFLICT (correo) DO UPDATE SET sub = excluded.sub WHERE personas.sub IS NULL OR personas.sub = excluded.sub RETURNING correo`,
    args: [correo, String(d.sub), new Date(ahora).toISOString()],
  }]);
  if (!filas.length) return { error: 'Ese correo ya se usó con otra cuenta de Google. Pide que te quiten y te agreguen de nuevo.', correo };

  const sesion = azar();
  await ad.lote([
    { sql: 'DELETE FROM sesiones WHERE vence < ?', args: [ahora] },
    { sql: 'INSERT INTO sesiones (hash, correo, vence) VALUES (?, ?, ?)', args: [await sha256(sesion), correo, ahora + DIAS * 86400_000] },
  ]);
  return { galletas: [galleta(COOKIE, sesion, DIAS * 86400), galleta(COOKIE_ENTRADA, '', 0)] };
}

// La persona de la sesión, con sus permisos vigentes, o null.
export async function quienEntra(req, env, ad, ahora = Date.now()) {
  const sesion = leerGalleta(req, COOKIE);
  if (!configurado(env) || !sesion) return null;
  const [s] = await ad.todos('SELECT correo FROM sesiones WHERE hash = ? AND vence > ?', [await sha256(sesion), ahora]);
  const persona = s && await cargarPersona(ad, env, s.correo);
  return puedeEntrar(persona) ? persona : null;
}

export async function salir(req, ad) {
  await ad.lote([{ sql: 'DELETE FROM sesiones WHERE hash = ?', args: [await sha256(leerGalleta(req, COOKIE))] }]);
  return galleta(COOKIE, '', 0);
}
