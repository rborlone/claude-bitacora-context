// Grafo de notas: cada nota es un punto y cada enlace, una línea. Se dibuja en un canvas, sin dependencias.
// La simulación (`paso`) no usa el navegador, para poder probarla.

const ALCANCE = 240; // más allá, dos puntos no se empujan
const LARGO = 70;    // largo natural de un enlace

// Avanza la simulación: los puntos cercanos se repelen, los enlazados se atraen y todos tienden al centro.
// nodos: [{ x, y, vx, vy, grado, fijo }] · enlaces: [{ a, b }] con los nodos · fuerza: de 1 (al empezar) a 0 (quieto)
export function paso(nodos, enlaces, fuerza) {
  const celdas = new Map(), celda = v => Math.floor(v / ALCANCE);
  nodos.forEach((n, i) => {
    n.i = i;
    const k = `${celda(n.x)},${celda(n.y)}`;
    if (!celdas.has(k)) celdas.set(k, []);
    celdas.get(k).push(n);
  });
  for (const n of nodos) {
    for (let cx = celda(n.x) - 1; cx <= celda(n.x) + 1; cx++) for (let cy = celda(n.y) - 1; cy <= celda(n.y) + 1; cy++) {
      for (const m of celdas.get(`${cx},${cy}`) || []) {
        if (m.i <= n.i) continue;
        let dx = n.x - m.x, dy = n.y - m.y;
        if (!dx && !dy) { dx = Math.cos(n.i); dy = Math.sin(n.i); } // en el mismo lugar: se separan hacia cualquier lado
        const d2 = dx * dx + dy * dy;
        if (d2 > ALCANCE * ALCANCE) continue;
        const f = fuerza * 900 / Math.max(d2, 100);
        n.vx += dx * f; n.vy += dy * f; m.vx -= dx * f; m.vy -= dy * f;
      }
    }
    n.vx -= n.x * 0.04 * fuerza;
    n.vy -= n.y * 0.04 * fuerza;
  }
  for (const { a, b } of enlaces) {
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
    const f = (d - LARGO) / d * fuerza / Math.min(a.grado, b.grado), parte = a.grado / (a.grado + b.grado);
    a.vx += dx * f * (1 - parte); a.vy += dy * f * (1 - parte); // el que tiene más enlaces se mueve menos
    b.vx -= dx * f * parte; b.vy -= dy * f * parte;
  }
  for (const n of nodos) {
    n.vx *= 0.6; n.vy *= 0.6;
    if (n.fijo) { n.vx = n.vy = 0; continue; }
    n.x += n.vx; n.y += n.vy;
  }
}

// alElegir(nodo) · alApuntar(nodo o null) · compacto: versión del panel, sin mover ni acercar.
export function crearGrafo(lienzo, { alElegir, alApuntar = () => {}, compacto = false }) {
  const ctx = lienzo.getContext('2d');
  const quieto = matchMedia('(prefers-reduced-motion: reduce)');
  let nodos = [], enlaces = [], porId = new Map(), vecinos = new Map();
  let ancho = 0, alto = 0, vista = { x: 0, y: 0, z: 1 }, seguir = true; // seguir: encuadrar solo, hasta que la persona mueva la vista
  let fuerza = 0, cuadro = 0, apuntado = null, grupo = null, colores = new Map();

  // Los colores vienen de variables CSS con light-dark(): el navegador los resuelve según el tema.
  function color(variable) {
    if (!colores.has(variable)) {
      const p = document.createElement('i');
      p.style.color = `var(${variable})`;
      lienzo.parentElement.append(p);
      colores.set(variable, getComputedStyle(p).color);
      p.remove();
    }
    return colores.get(variable);
  }
  const radio = n => (n.radio ?? (compacto ? 4 : 4 + Math.min(Math.sqrt(n.grado) * 1.8, 11))) + (n.actual ? 2 : 0);
  // Notas: círculos; repositorios: cuadrados; memorias: rombos. Así no todo depende del color.
  function trazar(n, x, y, r) {
    ctx.beginPath();
    if (n.forma === 'cuadro') ctx.rect(x - r, y - r, 2 * r, 2 * r);
    else if (n.forma === 'rombo') { ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); }
    else ctx.arc(x, y, r, 0, Math.PI * 2);
  }

  function encuadrar() {
    if (!nodos.length || !ancho) return;
    const xs = nodos.map(n => n.x), ys = nodos.map(n => n.y);
    const [x0, x1, y0, y1] = [xs, ys].flatMap(v => [v.reduce((a, b) => Math.min(a, b)), v.reduce((a, b) => Math.max(a, b))]);
    const [mx, my] = compacto ? [44, 24] : [90, 60];
    const z = Math.min((ancho - 2 * mx) / Math.max(x1 - x0, 1), (alto - 2 * my) / Math.max(y1 - y0, 1));
    vista = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: Math.max(0.05, Math.min(z, compacto ? 1 : 1.6)) };
  }
  const enPantalla = n => [(n.x - vista.x) * vista.z + ancho / 2, (n.y - vista.y) * vista.z + alto / 2];
  const enMundo = (x, y) => [(x - ancho / 2) / vista.z + vista.x, (y - alto / 2) / vista.z + vista.y];

  function dibujar() {
    const dpr = devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, ancho, alto);
    const cerca = apuntado && vecinos.get(apuntado);
    const destaca = n => (apuntado ? n === apuntado || cerca.has(n) : !grupo || n.grupo === grupo);
    const escala = Math.max(0.35, Math.min(1, Math.sqrt(vista.z)));

    for (const { a, b } of enlaces) {
      const viva = apuntado ? a === apuntado || b === apuntado : destaca(a) && destaca(b);
      ctx.globalAlpha = viva ? 1 : 0.2;
      ctx.strokeStyle = color(apuntado && viva ? '--acento' : '--arista');
      ctx.lineWidth = apuntado && viva ? 1.8 : 1;
      ctx.setLineDash(a.falta || b.falta ? [4, 4] : []);
      ctx.beginPath(); ctx.moveTo(...enPantalla(a)); ctx.lineTo(...enPantalla(b)); ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const n of nodos) {
      const [x, y] = enPantalla(n), r = radio(n) * escala;
      ctx.globalAlpha = destaca(n) ? 1 : 0.2;
      trazar(n, x, y, r);
      ctx.fillStyle = color(n.falta ? '--hoja' : n.color); ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = color(n.falta ? '--suave' : '--hoja'); ctx.stroke();
      if (n.actual) { ctx.beginPath(); ctx.arc(x, y, r + 3, 0, Math.PI * 2); ctx.lineWidth = 2; ctx.strokeStyle = color('--texto'); ctx.stroke(); }
    }

    // Nombres: primero los importantes, y solo los que caben sin pisarse.
    ctx.font = `${compacto ? 11 : 12}px ${getComputedStyle(lienzo).fontFamily}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.lineJoin = 'round';
    const puestos = [], peso = n => (n === apuntado ? 1e6 : 0) + (cerca?.has(n) ? 1e5 : 0) + (n.actual ? 1e4 : 0) + (n.forma === 'rombo' ? n.grado - 1e3 : n.grado);
    for (const n of [...nodos].sort((a, b) => peso(b) - peso(a))) {
      if (!destaca(n)) continue;
      // De las memorias, que suelen ser muchas, solo las fijadas; las demás, al acercarse o al apuntar a algo que enlazan.
      if (n.forma === 'rombo' && !n.fijada && n !== apuntado && vista.z < 2 && !(cerca?.has(n) && apuntado.forma !== 'cuadro')) continue;
      const [x, y] = enPantalla(n);
      if (x < -80 || y < -20 || x > ancho + 80 || y > alto + 20) continue;
      const max = compacto ? 18 : 32, texto = n.texto.length > max && n !== apuntado ? `${n.texto.slice(0, max - 1)}…` : n.texto;
      const w = ctx.measureText(texto).width / 2 + 3, arriba = y + radio(n) * escala + 4;
      const caja = [x - w, arriba, x + w, arriba + 14];
      if (n !== apuntado && puestos.some(p => caja[0] < p[2] && caja[2] > p[0] && caja[1] < p[3] && caja[3] > p[1])) continue;
      puestos.push(caja);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = color('--hoja'); ctx.lineWidth = 4; ctx.strokeText(texto, x, arriba);
      ctx.fillStyle = color(n.falta ? '--suave' : '--texto'); ctx.fillText(texto, x, arriba);
    }
    ctx.globalAlpha = 1;
  }

  function animar() {
    cuadro = 0;
    if (fuerza > 0.005) { paso(nodos, enlaces, fuerza); fuerza *= 0.98; if (seguir) encuadrar(); }
    dibujar();
    if (fuerza > 0.005) pedirCuadro();
  }
  function pedirCuadro() { if (!cuadro && ancho) cuadro = requestAnimationFrame(animar); }
  function agitar(f) {
    fuerza = Math.max(fuerza, f);
    if (quieto.matches || compacto) { // sin animación: se calcula de una vez
      for (; fuerza > 0.005; fuerza *= 0.96) paso(nodos, enlaces, fuerza);
      if (seguir) encuadrar();
    }
    pedirCuadro();
  }

  function medir() {
    const dpr = devicePixelRatio || 1;
    ancho = lienzo.clientWidth; alto = lienzo.clientHeight;
    if (!ancho || !alto) { ancho = 0; return; }
    lienzo.width = Math.round(ancho * dpr); lienzo.height = Math.round(alto * dpr);
    if (seguir) encuadrar();
    cancelAnimationFrame(cuadro); // cambiar el tamaño borra el dibujo: se repone en el mismo cuadro
    animar();
  }
  new ResizeObserver(medir).observe(lienzo);

  // --- puntero ---
  const punteros = new Map();
  let arrastre = null; // { nodo, x, y, movido }
  const donde = e => { const r = lienzo.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function nodoEn(x, y) {
    let mejor = null, menor = Infinity;
    for (const n of nodos) {
      const [nx, ny] = enPantalla(n), d = Math.hypot(nx - x, ny - y);
      if (d < menor && d <= Math.max(radio(n) + 5, 12)) { mejor = n; menor = d; }
    }
    return mejor;
  }
  function apuntar(n) {
    if (n === apuntado) return;
    apuntado = n;
    lienzo.style.cursor = n ? 'pointer' : compacto ? '' : 'grab';
    lienzo.title = n ? n.titulo : '';
    alApuntar(n);
    pedirCuadro();
  }
  function acercar(factor, x = ancho / 2, y = alto / 2) {
    const [mx, my] = enMundo(x, y);
    seguir = false;
    vista.z = Math.max(0.05, Math.min(vista.z * factor, 6));
    vista.x = mx - (x - ancho / 2) / vista.z; vista.y = my - (y - alto / 2) / vista.z;
    pedirCuadro();
  }
  function soltar() { if (arrastre?.nodo) arrastre.nodo.fijo = false; arrastre = null; }

  lienzo.addEventListener('pointerdown', e => {
    if (e.button) return;
    const [x, y] = donde(e);
    punteros.set(e.pointerId, [x, y]);
    if (!compacto) lienzo.setPointerCapture(e.pointerId);
    soltar();
    if (punteros.size === 1) arrastre = { nodo: nodoEn(x, y), x, y, movido: false };
  });
  lienzo.addEventListener('pointermove', e => {
    const [x, y] = donde(e), antes = punteros.get(e.pointerId);
    if (!antes) return apuntar(nodoEn(x, y));
    if (punteros.size === 2 && !compacto) { // dos dedos: acercar y mover
      const otro = [...punteros].find(([id]) => id !== e.pointerId)[1];
      const largo = p => Math.hypot(p[0] - otro[0], p[1] - otro[1]);
      acercar(largo([x, y]) / Math.max(largo(antes), 1), (x + otro[0]) / 2, (y + otro[1]) / 2);
    } else if (arrastre) {
      if (Math.hypot(x - arrastre.x, y - arrastre.y) > 4) arrastre.movido = true;
      if (arrastre.movido && !compacto) {
        seguir = false;
        if (arrastre.nodo) {
          arrastre.nodo.fijo = true;
          [arrastre.nodo.x, arrastre.nodo.y] = enMundo(x, y);
          if (quieto.matches) pedirCuadro(); else agitar(0.3);
        } else {
          vista.x -= (x - antes[0]) / vista.z; vista.y -= (y - antes[1]) / vista.z;
          pedirCuadro();
        }
      }
    }
    punteros.set(e.pointerId, [x, y]);
  });
  lienzo.addEventListener('pointerup', e => {
    const a = arrastre;
    punteros.delete(e.pointerId);
    soltar();
    if (a?.nodo && !a.movido) alElegir(a.nodo);
  });
  lienzo.addEventListener('pointercancel', e => { punteros.delete(e.pointerId); soltar(); });
  lienzo.addEventListener('pointerleave', e => { if (compacto) { punteros.delete(e.pointerId); soltar(); } apuntar(null); });
  if (!compacto) {
    lienzo.style.cursor = 'grab';
    lienzo.addEventListener('wheel', e => {
      e.preventDefault();
      acercar(Math.exp(-Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode ? 20 : 1))) * (e.ctrlKey ? 0.01 : 0.004)), ...donde(e));
    }, { passive: false });
  }

  return {
    // nodos: [{ id, texto, titulo, color, grupo, falta, actual }] · enlaces: [{ desde, hacia }]. Los que ya estaban conservan su lugar.
    poner(nuevos, conexiones) {
      const antes = porId;
      let cambio = nuevos.length !== nodos.length || conexiones.length !== enlaces.length;
      nodos = nuevos.map((n, i) => {
        const v = antes.get(n.id), giro = i * 2.4, lejos = 14 * Math.sqrt(i + 0.5);
        if (!v) cambio = true;
        return { ...n, grado: 0, vx: 0, vy: 0, x: v?.x ?? Math.cos(giro) * lejos, y: v?.y ?? Math.sin(giro) * lejos };
      });
      porId = new Map(nodos.map(n => [n.id, n]));
      vecinos = new Map(nodos.map(n => [n, new Set()]));
      const previos = new Set(enlaces.map(e => `${e.a.id}\n${e.b.id}`));
      enlaces = conexiones.map(e => ({ a: porId.get(e.desde), b: porId.get(e.hacia) })).filter(e => e.a && e.b);
      for (const { a, b } of enlaces) {
        a.grado++; b.grado++;
        vecinos.get(a).add(b); vecinos.get(b).add(a);
        if (!previos.has(`${a.id}\n${b.id}`)) cambio = true;
      }
      apuntado = porId.get(apuntado?.id) ?? null;
      soltar();
      if (cambio) agitar(antes.size ? 0.5 : 1); else pedirCuadro();
    },
    destacar(g) { grupo = g; pedirCuadro(); },
    acercar,
    ajustar() { seguir = true; encuadrar(); pedirCuadro(); },
    repintar() { colores = new Map(); pedirCuadro(); },
  };
}
