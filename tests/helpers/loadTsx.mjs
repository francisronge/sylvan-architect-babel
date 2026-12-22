import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

// Bundle local TSX for server rendering and share the test runner's React instance.
export async function loadTsx(file) {
  const compiled = await build({
    absWorkingDir: fileURLToPath(new URL('../../', import.meta.url)),
    entryPoints: [file], bundle: true, write: false, platform: 'node', format: 'esm',
    jsx: 'automatic', loader: { '.css': 'empty' },
    plugins: [{ name: 'local-test-dependencies', setup(builder) {
      builder.onResolve({ filter: /^[^./]/ }, ({ path }) => ({
        path: import.meta.resolve(path), external: true
      }));
    } }]
  });
  return import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`);
}
