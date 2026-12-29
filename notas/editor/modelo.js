// Convierte un modelo DBML ya interpretado en un diagrama entidad-relación de Mermaid. Sin dependencias.

// Mermaid no acepta espacios ni la mayoría de los signos en tipos y columnas.
const palabra = s => {
  const p = String(s).normalize('NFC').replace(/[^\p{L}\p{N}_(),[\]-]+/gu, '_').replace(/^_+(?=.)|(?<=.)_+$/g, '');
  return /^\p{L}/u.test(p) ? p : `c_${p}`;
};
const cita = s => String(s).replace(/"/g, "'").replace(/[\s<>`]+/g, ' ').trim();
const nombreDe = t => (t.schemaName && t.schemaName !== 'public' ? `${t.schemaName}.${t.name ?? t.tableName}` : t.name ?? t.tableName);

export function modeloAMermaid(db) {
  const ids = new Map();
  const lineas = ['erDiagram'];
  const entidad = (nombre, titulo, filas) => {
    ids.set(nombre, `e${ids.size}`);
    lineas.push(`  ${ids.get(nombre)}["${cita(titulo)}"]${filas.length ? ' {' : ''}`, ...filas.map(f => `    ${f}`), ...(filas.length ? ['  }'] : []));
  };

  // La columna que apunta a otra tabla: el lado "muchos" o, en las relaciones uno a uno, el segundo.
  const foraneas = new Set();
  const muchos = e => /\*/.test(e.relation);
  for (const { endpoints: [a, b] } of db.refs) {
    if (muchos(a) && muchos(b)) continue;
    const lado = muchos(a) ? a : b;
    for (const c of lado.fieldNames) foraneas.add(`${nombreDe(lado)}\n${c}`);
  }

  for (const t of db.tables) {
    const nombre = nombreDe(t);
    const compuesta = new Set(t.indexes.filter(i => i.pk).flatMap(i => i.columns.map(c => c.value)));
    entidad(nombre, nombre, t.fields.map(f => {
      const claves = [
        ...(f.pk || compuesta.has(f.name) ? ['PK'] : []), ...(foraneas.has(`${nombre}\n${f.name}`) ? ['FK'] : []), ...(f.unique ? ['UK'] : []),
      ].join(', ');
      const detalle = [
        f.not_null && 'no nulo', f.increment && 'autoincremental', f.dbdefault && `por defecto ${f.dbdefault.value}`, f.note?.value,
      ].filter(Boolean).map(cita).join(' · ');
      return [palabra(f.type.type_name), palabra(f.name), claves, detalle && `"${detalle}"`].filter(Boolean).join(' ');
    }));
  }
  for (const e of db.enums) {
    const nombre = nombreDe(e);
    entidad(`enum\n${nombre}`, `${nombre} (enum)`, e.values.map(v => `valor ${palabra(v.name)}${v.note?.value ? ` "${cita(v.note.value)}"` : ''}`));
  }

  const opcional = e => /^0|\?/.test(e.relation);
  for (const { name, endpoints: [a, b] } of db.refs) {
    const [x, y] = [ids.get(nombreDe(a)), ids.get(nombreDe(b))];
    if (!x || !y) continue;
    const izq = muchos(a) ? '}o' : opcional(a) ? '|o' : '||', der = muchos(b) ? 'o{' : opcional(b) ? 'o|' : '||';
    // Se nombra con la columna foránea; en muchos a muchos, con el nombre que tenga la relación.
    const lado = muchos(a) && muchos(b) ? null : muchos(a) ? a : b;
    lineas.push(`  ${x} ${izq}--${der} ${y} : "${cita(name || lado?.fieldNames.join(', ') || ' ')}"`);
  }
  return lineas.join('\n');
}
