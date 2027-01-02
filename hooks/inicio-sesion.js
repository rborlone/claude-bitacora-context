#!/usr/bin/env node
// Hook SessionStart: lo que se imprime aquí entra al contexto de Claude al iniciar, reanudar o tras compactar.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { abrirAlmacen } from '../almacen.js';
import { textoInicio } from '../contexto.js';
import { enLinea } from '../notas/en-linea.js';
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
  // El proyecto de notas se consulta solo si este repositorio vive en la nube. Si falla, se entregan igual las memorias.
  const conNotas = modo === 'nube' && almacen.nube && enLinea(almacen.config);
  const [{ memorias }, contexto] = await Promise.all([
    almacen.recientes({ p, limite: 15 }), conNotas ? almacen.nube.notasContexto({ repo: p.id }).catch(() => null) : null,
  ]);
  process.stdout.write(textoInicio({ p, modo, memorias, contexto }));
} catch {}
