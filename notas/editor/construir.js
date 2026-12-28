// Genera ../web/vendor.js y ../web/LICENCIAS.txt (las licencias de lo que quedó dentro del paquete).
import { build } from 'esbuild';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { metafile } = await build({
  entryPoints: ['entrada.js'], outfile: '../web/vendor.js', bundle: true, minify: true, format: 'esm', target: 'es2022', metafile: true,
});
const paquetes = new Set();
for (const [archivo, { bytesInOutput }] of Object.entries(Object.values(metafile.outputs)[0].inputs)) {
  const m = /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(archivo);
  if (m && bytesInOutput) paquetes.add(m[1]);
}
writeFileSync('../web/LICENCIAS.txt', [...paquetes].sort().map(p => {
  const dir = join('node_modules', p);
  const { version } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const licencia = readdirSync(dir).find(f => /^licen[cs]e/i.test(f));
  if (!licencia) throw new Error(`${p} no trae licencia`);
  return `${p} ${version}\n\n${readFileSync(join(dir, licencia), 'utf8').trim()}\n`;
}).join(`\n${'-'.repeat(80)}\n\n`));
