import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build as viteBuild } from 'vite';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('..', import.meta.url));

// Bundle checks inspect the same in-memory production output. A filtered
// component test must not start a Vite build.
async function buildProductionApp(app = 'internal') {
  const previous = process.env.NODE_ENV;
  const previousApp = process.env.BABEL_APP;
  process.env.NODE_ENV = 'production';
  process.env.BABEL_APP = app;
  try {
    const result = await viteBuild({ root, logLevel: 'silent', build: { write: false } });
    return (Array.isArray(result) ? result : [result]).flatMap(build => build.output);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
    if (previousApp === undefined) delete process.env.BABEL_APP;
    else process.env.BABEL_APP = previousApp;
  }
}

let production;
const productionOutputs = () => production ??= buildProductionApp();

test('the production app bundle contains no development window bridge', async () => {
  const code = (await productionOutputs())
    .map(chunk => chunk.code || (typeof chunk.source === 'string' ? chunk.source : '')).join('\n');
  assert.ok(code.includes('babel-build'), 'the build under test is the app entry');
  assert.deepEqual([...new Set(code.match(/__BABEL_DEV_[A-Z_]+__/g) || [])], []);
  assert.ok(!code.includes('devBundle'), 'a query cannot load an unvalidated analysis');
});

async function productionChunks(build = productionOutputs()) {
  const outputs = (await build).filter(output => output.type === 'chunk');
  const byName = new Map(outputs.map(chunk => [chunk.fileName, chunk]));
  const firstLoad = new Set();
  const visit = chunk => {
    if (firstLoad.has(chunk)) return;
    firstLoad.add(chunk);
    for (const name of chunk.imports) visit(byName.get(name));
  };
  visit(outputs.find(chunk => chunk.isEntry));
  return { outputs, firstLoad };
}

test('public Babel ships the public workspace and defers the Library, editor and Replay', async () => {
  const { outputs, firstLoad } = await productionChunks(buildProductionApp('public'));
  const modules = chunks => new Set([...chunks].flatMap(chunk => Object.entries(chunk.modules)
    .filter(([, module]) => module.renderedLength > 0).map(([id]) => path.relative(root, id))));
  const home = modules(firstLoad), shipped = modules(outputs);
  assert.ok(home.has('publicApp/PublicApp.tsx'));
  assert.ok(!shipped.has('App.tsx'), 'the internal workspace must stay out of public Babel');
  for (const id of ['components/library/Library.tsx', 'components/annotations/AnnotatedReplay.tsx',
    'components/TreeVisualizer.tsx', 'replay/prepareReplay.ts']) {
    assert.ok(shipped.has(id), id + ' is missing from the public build');
    assert.ok(!home.has(id), id + ' loads on the first screen');
  }
});

test('the lazy Library includes the first reflection without another request or a home screen download', async () => {
  const { outputs, firstLoad } = await productionChunks();
  const figure = await readFile(path.join(root, 'components/library/scene/visitor.glb.gz'));
  const carriesFigure = chunk => chunk.code.includes(figure.toString('base64'));
  assert(![...firstLoad].some(carriesFigure), 'the home screen would pay for the traveller');
  assert(outputs.some(carriesFigure), 'the first reflection would need a separate download');
});

test('the catalogue carries separate prints for the spread and the fold without loading either on the home screen', async () => {
  const { outputs, firstLoad } = await productionChunks();
  const print = async file => {
    const bytes = (await readFile(path.join(root, 'components/library', file))).toString('base64');
    const illustrated = chunk => chunk.code.includes(bytes);
    assert(![...firstLoad].some(illustrated), file + ' should travel only with the Library');
    const chunk = outputs.find(illustrated);
    assert(chunk, 'opening the catalogue would have to fetch ' + file);
    return chunk.fileName;
  };
  assert.notEqual(await print('well.webp'), await print('well-folded.webp'), 'a phone would download both prints');
});

test('first load leaves Replay construction and the renderer to the lazily loaded tree view chunk', async () => {
  const { outputs, firstLoad } = await productionChunks();
  const modules = [...firstLoad].flatMap(chunk => Object.entries(chunk.modules)
    .filter(([, module]) => module.renderedLength > 0).map(([id]) => path.relative(root, id)));
  assert(modules.includes('App.tsx'));
  for (const heavy of ['components/AsyncTreeVisualizer.tsx', 'components/TreeVisualizer.tsx', 'replay/replayCompiler.ts', 'replay/prepareReplay.ts']) {
    assert(!modules.includes(heavy), `${heavy} is in the first-load bundle`);
  }
  assert.deepEqual(modules.filter(id => id.startsWith('components/renderer/')), [], 'no renderer module loads first');
  const tree = outputs.find(chunk => chunk.isDynamicEntry
    && Object.keys(chunk.modules).some(id => path.relative(root, id) === 'components/AsyncTreeVisualizer.tsx'));
  assert(tree && !firstLoad.has(tree) && Object.keys(tree.modules).some(id => path.relative(root, id) === 'components/TreeVisualizer.tsx'),
    'the tree view builds as its own chunk');
});

test('the tree view shows the preparation status until its chunk loads, then mounts synchronously', async () => {
  const compiled = await build({
    stdin: { contents: "export { default, preloadTreeVisualizer } from './components/LazyTreeVisualizer.tsx';", resolveDir: root, loader: 'tsx' },
    bundle: true, write: false, platform: 'node', format: 'esm', jsx: 'automatic', loader: { '.css': 'empty' },
    plugins: [{ name: 'tree-stub', setup(builder) {
      builder.onResolve({ filter: /^\.\/AsyncTreeVisualizer$/ }, () => ({ path: 'tree', namespace: 'stub' }));
      builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
        contents: "import React from 'react'; export default ({ sentence }) => React.createElement('p', { 'data-tree': 'ready' }, sentence);",
        loader: 'tsx', resolveDir: root
      }));
      builder.onResolve({ filter: /^[^./]/ }, ({ path }) => ({ path: pathToFileURL(require.resolve(path)).href, external: true }));
    } }]
  });
  const { default: LazyTreeVisualizer, preloadTreeVisualizer } = await import(
    `data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}`
  );
  const render = () => renderToStaticMarkup(React.createElement(LazyTreeVisualizer, { sentence: 'Mia laughed' }));
  assert.match(render(), /role="status" aria-label="Loading"/);
  assert.doesNotMatch(render(), /data-tree/);
  const first = preloadTreeVisualizer();
  assert.equal(preloadTreeVisualizer(), first, 'the chunk is requested once');
  await first;
  assert.equal(render(), '<p data-tree="ready">Mia laughed</p>', 'a loaded chunk renders on the first pass, with no loading flash');
});
