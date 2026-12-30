// Las notas en línea vistas desde Claude: las mismas operaciones que boveda.js, ejecutadas en la nube y sin pasar por la carpeta.
import { hostname } from 'node:os';
import { clienteNube } from '../nube.js';
import { filtrarSecretos } from '../secretos.js';
import { falla } from './comun.js';

// Con una llave personal se entra a la app en línea, con los permisos de esa persona; si no, a la API, que lo permite todo.
export const accesoNotas = c => (c.tokenNotas && c.urlNotas ? { url: c.urlNotas, token: c.tokenNotas } : { url: c.url, token: c.token });

// Claude usa las notas en línea si la bitácora vive en la nube, salvo que "notas_nube" sea false.
export function enLinea(c) {
  const { url, token } = accesoNotas(c);
  return !!(url && token) && (c.notasNube || (c.modo === 'nube' && !c.notasLocales));
}

export function bovedaEnLinea(config, opcionesNube = {}) {
  const acceso = accesoNotas(config), equipo = hostname().split('.')[0];
  // Repetir una lectura es inofensivo; una escritura pudo alcanzar a quedar aunque se corte la respuesta.
  const lectura = clienteNube({ ...acceso, reintentos: 1, ...opcionesNube }), escritura = clienteNube({ ...acceso, ...opcionesNube, reintentos: 0 });
  async function pedir(nube, op, args) {
    try { return await nube[op](args); }
    catch (e) {
      if (/Operación desconocida/.test(e.message)) e.message = 'La nube tiene una versión anterior de Bitácora. Hay que volver a publicarla: npm run configurar y, si se usa la web, npm run configurar-web';
      else if (e.red && nube === escritura) e.message += '. No se sabe si el cambio alcanzó a quedar: revisa la nota antes de repetirlo';
      else if (e.estado >= 400 && e.estado < 500 && e.estado !== 401) e.message = e.message.replace(/^La nube respondió \d+: /, '');
      throw e;
    }
  }
  const leer = (metodo, args) => pedir(lectura, 'notasBoveda', { metodo, args });
  const cambiar = (metodo, args) => pedir(escritura, 'notasBoveda', { metodo, args, claude: true, equipo });
  const revisar = n => {
    if (config.notasFiltrarSecretos !== false && typeof n.texto === 'string' && filtrarSecretos(n.texto) !== n.texto) {
      falla(422, 'No se guardó: el texto parece tener una contraseña o clave, y las notas están en línea');
    }
    return n;
  };
  return {
    arbol: () => leer('arbol'),
    leer: ruta => leer('leer', ruta),
    buscar: c => leer('buscar', c),
    leerTexto: async ruta => await pedir(lectura, 'notasLeer', { ruta }) ?? falla(404, `No existe la nota: ${ruta}`),
    crear: async n => cambiar('crear', revisar(n)),
    guardar: async n => cambiar('guardar', revisar(n)),
    crearProyecto: p => cambiar('crearProyecto', p),
    mover: m => cambiar('mover', m),
    borrar: b => cambiar('borrar', b),
  };
}
