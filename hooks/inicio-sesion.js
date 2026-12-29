#!/usr/bin/env node
// Hook SessionStart: lo que se imprime aquí entra al contexto de Claude al iniciar, reanudar o tras compactar.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { abrirAlmacen } from '../almacen.js';
import { infoProyecto } from '../proyecto.js';
import { leerEntrada } from './leer-entrada.js';

try {
  const { cwd = process.cwd() } = leerEntrada();
  const almacen = abrirAlmacen({ opcionesNube: { espera: 7000, reintentos: 0 } });

  // Importa en segundo plano los transcripts y la documentación que cambiaron desde la última vez (la primera vez, todo el historial),
  // trae de la nube la lista de proyectos y sube lo que quedó pendiente.
  // Recoge también la respuesta final de sesiones anteriores, que el hook Stop puede no alcanzar a leer.
  const script = fileURLToPath(new URL('../importar-historial.js', import.meta.url));
  spawn(process.execPath, ['--no-warnings', script], { detached: true, stdio: 'ignore' }).unref();

  const p = infoProyecto(cwd);
  const { modo } = almacen.ajustes(p);
  const { memorias } = await almacen.recientes({ p, limite: 15 });
  const lineas = [
    '# Bitácora: memoria persistente (servidor MCP "bitacora")',
    'Herramientas: bitacora_buscar (memorias + conversaciones pasadas, incluso compactadas + documentación indexada), bitacora_guardar, bitacora_indexar, bitacora_recientes, bitacora_olvidar, bitacora_modo (local o nube por proyecto).',
    'Notas del usuario en markdown: bitacora_notas (listar y buscar), bitacora_nota_leer, bitacora_nota_escribir, bitacora_nota_organizar, bitacora_nota_importar (archivos .md), bitacora_notas_abrir (la app), bitacora_notas_conectar.',
    'Antes de preguntar algo que pudo tratarse en otra sesión, búscalo. Guarda decisiones, hechos y preferencias que valga la pena recordar.',
  ];
  if (memorias.length) {
    lineas.push('', `## Memorias recientes de ${p.id} (${modo})`);
    for (const m of memorias) lineas.push(`- #${m.id} [${m.tipo}] ${m.creado.slice(0, 10)}: ${m.texto.replace(/\s+/g, ' ').slice(0, 300)}`);
  }
  process.stdout.write(lineas.join('\n') + '\n');
} catch {}
