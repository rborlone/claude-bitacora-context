#!/usr/bin/env node
// Aplica el filtro de secretos a lo que ya está en la base local (memorias e historial), respetando los proyectos
// que tienen el filtro desactivado. Con --simular solo cuenta. Nunca imprime los secretos.
import { abrirAlmacen } from './almacen.js';
import { filtrarSecretos } from './secretos.js';

const simular = process.argv.includes('--simular');
const almacen = abrirAlmacen({ nube: null });
const { db } = almacen;
const filtra = new Map();
const debeFiltrar = id => {
  if (!filtra.has(id)) filtra.set(id, almacen.ajustes({ id, raiz: '' }).filtrar);
  return filtra.get(id);
};

const cambios = { memorias: 0, mensajes: 0 };
db.exec('BEGIN IMMEDIATE');
try {
  for (const tabla of ['memorias', 'mensajes']) {
    const tags = tabla === 'memorias' ? ', tags' : '';
    const actualizar = db.prepare(`UPDATE ${tabla}_datos SET texto = ?${tags ? ', tags = ?' : ''} WHERE id = ?`);
    for (const f of db.prepare(`SELECT id, proyecto, texto${tags} FROM ${tabla}_datos`).all()) {
      if (!debeFiltrar(f.proyecto)) continue;
      const texto = filtrarSecretos(f.texto);
      const t = tags ? filtrarSecretos(f.tags) : undefined;
      if (texto === f.texto && t === f.tags) continue;
      cambios[tabla]++;
      if (!simular) actualizar.run(...(tags ? [texto, t, f.id] : [texto, f.id]));
    }
  }
  db.exec(simular ? 'ROLLBACK' : 'COMMIT');
} catch (e) { db.exec('ROLLBACK'); throw e; }

const sinFiltro = [...filtra].filter(([, f]) => !f).map(([id]) => id);
console.log(`${simular ? 'Se filtrarían' : 'Filtradas'}: ${cambios.memorias} memorias y ${cambios.mensajes} mensajes.`);
if (sinFiltro.length) console.log(`Proyectos sin filtro (no se tocaron): ${sinFiltro.join(', ')}`);
