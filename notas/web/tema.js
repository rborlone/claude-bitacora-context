// Aplica el tema elegido antes de pintar la página, para que no parpadee. Sin elección, se usa el del equipo.
try {
  const tema = JSON.parse(localStorage.getItem('notas.tema'));
  if (tema === 'dia' || tema === 'noche') document.documentElement.dataset.tema = tema;
} catch {}
