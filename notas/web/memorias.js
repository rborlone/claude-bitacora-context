// La vista de memorias (solo en línea y para el administrador principal): lo que Claude guardó en la bitácora, de todos los repositorios.
import { plano, sinMd } from './enlaces.js';

const TIPOS = { hecho: 'Hecho', decision: 'Decisión', tarea: 'Tarea', nota: 'Nota', resumen: 'Resumen', preferencia: 'Preferencia' };
const PAGINA = 50;

// Un nombre corto para cada repositorio; si dos terminan igual, se agrega de dónde es cada uno.
export function nombresCortos(ids) {
  const partes = id => id.split('/').filter(Boolean), corto = (id, n) => partes(id).slice(-n).join('/');
  return new Map(ids.map(id => {
    let n = 1;
    while (n < partes(id).length && ids.some(o => o !== id && corto(o, n) === corto(id, n))) n++;
    return [id, id ? corto(id, n) || id : 'Sin repositorio'];
  }));
}
// La primera frase, sin cortar palabras.
export function resumen(texto, largo) {
  const linea = texto.trim().split('\n')[0].replace(/^#+\s*/, ''), frase = /^.*?[^\s.]{2}\.(?=\s|$)/.exec(linea)?.[0] ?? linea;
  return frase.length <= largo ? frase : `${frase.slice(0, largo).replace(/\s+\S*$/, '')}…`;
}
// ¿El repositorio parece ser de ese proyecto de notas? Compara sin espacios, tildes ni signos.
const pegado = t => plano(t).replace(/[^\p{L}\p{N}]/gu, '');
export const seParece = (repo, proyecto) => pegado(proyecto).length >= 4 && pegado(repo).includes(pegado(proyecto));
// Muchas memorias parten con su fecha, que no sirve de nombre.
const sinFecha = t => t.trim().replace(/^\d{4}-\d{2}-\d{2}[\s:.,-]*(\p{L}?)/u, (_, l) => l.toUpperCase());
export const tituloDe = texto => resumen(sinFecha(texto), 60).replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').replace(/[ .…]+$/, '').trim() || 'Memoria';

export function crearMemorias({ $, el, api, q, intentar, preguntar, resaltado, fecha, abrirEnlace, crearDesde, alcance, verTodos }) {
  let visible = false, turno = 0, limite = PAGINA, pintado = '', nombres = new Map(), editando = null, repos = [], alcanceVisto = null;

  async function cargar({ callado = false } = {}) {
    const deNotas = alcance(); // el proyecto de notas elegido; '' = todos
    if (deNotas !== alcanceVisto) { alcanceVisto = deNotas; limite = PAGINA; $('memorias-proyecto').value = '*'; }
    const mio = ++turno, consulta = $('memorias-buscar').value.trim(), tipo = $('memorias-tipo').value, estado = $('memorias-estado').value, proyecto = $('memorias-proyecto').value;
    const r = await api('GET', `/api/memorias?limite=${limite}&q=${q(consulta)}&tipo=${q(tipo)}&estado=${q(estado)}${proyecto === '*' ? '' : `&proyecto=${q(proyecto)}`}${deNotas ? `&notas=${q(deNotas)}` : ''}`);
    if (mio !== turno || !visible) return;
    const huella = JSON.stringify([r, consulta, deNotas]);
    if (callado && huella === pintado) return;
    pintado = huella;
    pintar(r, consulta);
  }
  function pintar({ memorias, hayMas, proyectos }, consulta) {
    const deNotas = alcanceVisto;
    $('memorias-repos').hidden = !deNotas;
    if (proyectos.length) {
      repos = proyectos;
      nombres = nombresCortos(proyectos.map(p => p.id));
      const elegido = $('memorias-proyecto').value;
      proyectos = proyectos.filter(p => p.n && (!deNotas || p.notas === deNotas));
      $('memorias-proyecto').replaceChildren(el('option', { value: '*' }, `Todos (${proyectos.reduce((n, p) => n + p.n, 0)})`),
        ...proyectos.sort((a, b) => nombres.get(a.id).localeCompare(nombres.get(b.id), 'es')).map(p => el('option', { value: p.id, title: p.id }, `${nombres.get(p.id)} (${p.n})`)));
      $('memorias-proyecto').value = proyectos.some(p => p.id === elegido) ? elegido : '*';
    }
    const terminos = plano(consulta).match(/[\p{L}\p{N}_]+/gu) ?? [];
    $('memorias-cuenta').textContent = `${memorias.length}${hayMas ? '+' : ''} ${memorias.length === 1 ? 'memoria' : 'memorias'}`;
    $('memorias-lista').replaceChildren(...(memorias.length ? memorias.map(m => tarjeta(m, terminos)) : vacio(deNotas, consulta)),
      ...(hayMas ? [el('button', { className: 'mas-memorias', onclick: intentar(() => { limite += PAGINA; return cargar(); }) }, 'Ver más')] : []));
  }
  const vacio = (deNotas, consulta) => {
    const texto = t => el('p', { className: 'nada' }, t), acciones = (...b) => el('div', { className: 'acciones' }, ...b);
    const todas = el('button', { onclick: verTodos }, 'Ver las de todos los proyectos');
    if (deNotas && !repos.some(p => p.notas === deNotas)) {
      return [texto(`Elige los repositorios de ${deNotas} para ver aquí lo que Claude ha guardado de ellos.`), acciones(el('button', { className: 'principal', onclick: elegirRepos }, 'Elegir repositorios'), todas)];
    }
    if (consulta || $('memorias-tipo').value || $('memorias-estado').value !== 'vigentes') return [texto('Ninguna memoria coincide.'), ...(deNotas ? [acciones(todas)] : [])];
    return [texto(deNotas ? `Todavía no hay memorias de los repositorios de ${deNotas}.` : 'Todavía no hay memorias.')];
  };

  // --- los repositorios de un proyecto de notas ---
  let marcados = new Set();
  function elegirRepos() {
    const suyos = repos.filter(p => p.notas === alcanceVisto).map(p => p.id);
    const parecidos = suyos.length ? [] : repos.filter(p => !p.notas && seParece(p.id, alcanceVisto)).map(p => p.id);
    marcados = new Set([...suyos, ...parecidos]);
    $('repos-titulo').textContent = `Repositorios de ${alcanceVisto}`;
    $('repos-ayuda').textContent = parecidos.length ? 'Dejé marcados los que se parecen al nombre del proyecto. Revísalos antes de guardar.' : 'Sus memorias aparecerán al elegir este proyecto. Cada repositorio pertenece a un solo proyecto.';
    $('repos-filtro').value = $('repos-error').textContent = '';
    pintarRepos();
    $('repos').showModal();
  }
  function pintarRepos() {
    const filtro = plano($('repos-filtro').value.trim());
    const lista = repos.filter(p => plano(p.id).includes(filtro)).sort((a, b) => marcados.has(b.id) - marcados.has(a.id) || nombres.get(a.id).localeCompare(nombres.get(b.id), 'es'));
    $('repos-lista').replaceChildren(...(lista.length ? lista.map(p => el('label', {},
      el('input', { type: 'checkbox', checked: marcados.has(p.id), onchange: e => { e.target.checked ? marcados.add(p.id) : marcados.delete(p.id); } }),
      el('span', {}, nombres.get(p.id), el('small', {}, [p.id, `${p.n} ${p.n === 1 ? 'memoria' : 'memorias'}`, p.notas && p.notas !== alcanceVisto ? `ahora en ${p.notas}` : ''].filter(Boolean).join(' · '))))) : [el('p', { className: 'nada' }, 'Ninguno coincide')]));
  }
  $('repos-filtro').addEventListener('input', pintarRepos);
  $('repos-filtro').addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
  $('memorias-repos').onclick = elegirRepos;
  $('repos-cancelar').onclick = () => $('repos').close();
  $('repos').querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    $('repos-guardar').disabled = true;
    try { await api('POST', '/api/repositorios', { proyecto: alcanceVisto, repos: [...marcados] }); $('repos').close(); await intentar(cargar)(); }
    catch (err) { $('repos-error').textContent = err.message; }
    finally { $('repos-guardar').disabled = false; }
  });

  // Los [[enlaces]] a notas se pueden seguir; el resto entra como texto.
  const conEnlaces = (texto, terminos) => texto.split(/(\[\[[^[\]\n]+\]\])/).flatMap((t, i) => {
    if (i % 2 === 0) return resaltado(t, terminos);
    const destino = t.slice(2, -2);
    return [el('button', { className: 'enlace', onclick: () => abrirEnlace(destino.split('|')[0]) }, destino.split('|').at(-1))];
  });
  function tarjeta(m, terminos) {
    const boton = (t, f) => el('button', { ariaLabel: `${t}: memoria n${m.id}`, onclick: f }, t);
    const marca = { fijada: 'Fijada', archivada: 'Archivada' }[m.estado];
    return el('article', { className: `memoria ${m.estado ?? ''}`.trim() },
      el('header', {}, el('strong', {}, TIPOS[m.tipo] ?? m.tipo), el('span', { title: m.proyecto }, nombres.get(m.proyecto) ?? m.proyecto), el('time', { dateTime: m.creado }, fecha(m.creado)), el('span', {}, `#n${m.id}`), ...(marca ? [el('span', { className: 'estado' }, marca)] : [])),
      el('p', {}, ...conEnlaces(m.texto, terminos)),
      el('footer', {}, el('span', {}, ...resaltado(m.tags, terminos)),
        ...(m.estado === 'archivada' ? [] : [m.estado ? boton('Soltar', marcar(m, null)) : boton('Fijar', marcar(m, 'fijada'))]),
        m.estado === 'archivada' ? boton('Desarchivar', marcar(m, null)) : boton('Archivar', marcar(m, 'archivada')), boton('Corregir', () => editar(m)), boton('Convertir en nota', () => convertir(m)), boton('Borrar', () => borrar(m))));
  }

  const marcar = (m, estado) => intentar(async () => { await api('POST', '/api/marcar-memoria', { id: m.id, estado }); await cargar(); });
  function editar(m) {
    editando = m;
    $('memoria-titulo').textContent = `Corregir la memoria #n${m.id}`;
    $('memoria-texto').value = m.texto;
    $('memoria-tags').value = m.tags;
    $('memoria-tipo').value = m.tipo;
    $('memoria-error').textContent = '';
    $('memoria').showModal();
    $('memoria-texto').focus();
  }
  $('memoria').querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    $('memoria-guardar').disabled = true;
    try {
      await api('PUT', '/api/memoria', { id: editando.id, texto: $('memoria-texto').value, tipo: $('memoria-tipo').value, tags: $('memoria-tags').value, previo: editando.texto });
      $('memoria').close();
      await intentar(cargar)();
    } catch (err) { $('memoria-error').textContent = err.message; }
    finally { $('memoria-guardar').disabled = false; }
  });
  $('memoria-cancelar').onclick = () => $('memoria').close();
  $('memoria').addEventListener('cancel', e => {
    if ($('memoria-texto').value === editando.texto && $('memoria-tags').value === editando.tags && $('memoria-tipo').value === editando.tipo) return;
    e.preventDefault();
    $('memoria-error').textContent = 'Hay cambios sin guardar: elige Guardar o Cancelar.';
  });

  const borrar = m => preguntar(`¿Borrar para siempre la memoria #n${m.id}? Claude dejará de recordarla.`, {
    aceptar: 'Borrar para siempre', hacer: async () => { await api('POST', '/api/borrar-memoria', { id: m.id }); await cargar(); },
  });
  // El texto pasa a la nota, y la memoria queda en una línea que la nombra, para que haya un solo original.
  const convertir = m => crearDesde({
    titulo: tituloDe(m.texto), proyecto: repos.find(p => p.id === m.proyecto)?.notas,
    texto: t => `# ${t}\n\n${m.texto}\n\n---\nViene de la memoria n${m.id} (${m.proyecto || 'sin repositorio'}, ${m.creado.slice(0, 10)}).\n`,
    alCrear: ruta => api('PUT', '/api/memoria', { id: m.id, tipo: m.tipo, tags: m.tags, previo: m.texto, texto: `${resumen(m.texto, 200)} Detalle en la nota [[${sinMd(ruta)}]].` }),
  });

  $('memorias-tipo').replaceChildren(el('option', { value: '' }, 'Todos'), ...Object.entries(TIPOS).map(([v, t]) => el('option', { value: v }, t)));
  $('memoria-tipo').replaceChildren(...Object.entries(TIPOS).map(([v, t]) => el('option', { value: v }, t)));
  const desdeCero = intentar(() => { limite = PAGINA; $('memorias-lista').scrollTop = 0; return cargar(); });
  for (const id of ['memorias-tipo', 'memorias-estado', 'memorias-proyecto']) $(id).addEventListener('change', desdeCero);
  let espera;
  $('memorias-buscar').addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(desdeCero, 200); });

  return {
    visible: () => visible,
    // `repo`: muestra solo las de ese repositorio.
    async mostrar(consulta, repo) {
      visible = true;
      document.body.classList.add('con-memorias');
      $('memorias').hidden = false;
      $('ver-memorias').setAttribute('aria-pressed', 'true');
      if (innerWidth <= 720) document.body.classList.add('sin-lateral'); // en el celular la lista taparía las memorias
      if (consulta !== undefined) { $('memorias-buscar').value = consulta; $('memorias-tipo').value = ''; $('memorias-estado').value = consulta ? 'todas' : 'vigentes'; if ($('memorias-proyecto').options.length) $('memorias-proyecto').value = '*'; }
      if (!$('memorias-proyecto').options.length) $('memorias-proyecto').append(el('option', { value: '*' }, 'Todos'));
      if (repo !== undefined) {
        alcanceVisto = alcance(); // para que cargar() no lo devuelva a "Todos"
        if (![...$('memorias-proyecto').options].some(o => o.value === repo)) $('memorias-proyecto').append(el('option', { value: repo }, repo));
        $('memorias-proyecto').value = repo;
      }
      limite = PAGINA;
      await cargar();
    },
    ocultar() {
      if (!visible) return false;
      visible = false;
      document.body.classList.remove('con-memorias');
      $('memorias').hidden = true;
      $('ver-memorias').setAttribute('aria-pressed', 'false');
      return true;
    },
    actualizar: () => cargar({ callado: true }),
  };
}
