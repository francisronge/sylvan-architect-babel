// Lights the Library once, in Blender, and keeps the result as a texture:
//   node scripts/bakeLibraryLight.mjs [samples]
// Run it after any change to the carpentry, the lamps or the colours of the
// large surfaces, then expose the arrival still again. It needs Blender 4.2 or
// later (BLENDER names it if it is not on the path) and a graphics processor.
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const folder = await mkdtemp(path.join(os.tmpdir(), 'library-light-'));
try {
  const module = path.join(folder, 'geometry.mjs');
  await build({ entryPoints: [path.join(here, 'libraryLight/geometry.ts')], outfile: module, bundle: true, format: 'esm', platform: 'node' });
  const { scene } = await import(module);
  await writeFile(path.join(folder, 'scene.json'), JSON.stringify(scene()));
  const target = path.resolve(here, '../public/library/bounce.webp');
  const blender = spawnSync(process.env.BLENDER ?? 'blender', [
    '--background', '--factory-startup', '--python-exit-code', '1', '--python', path.join(here, 'libraryLight/bake.py'),
    '--', path.join(folder, 'scene.json'), target, process.argv[2] ?? '1024',
  ], { stdio: 'inherit' });
  if (blender.status !== 0) throw new Error('Blender could not finish the bake.');
} finally {
  await rm(folder, { recursive: true, force: true });
}
