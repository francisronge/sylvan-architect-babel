#!/usr/bin/env node
// Decides which checks a change needs, so CI and agents skip work a change
// cannot affect.
//
//   markdown-only: every changed file is Markdown that no check reads, and
//     none was deleted or renamed, so every heavy job is skipped. A check
//     reads a Markdown file when a test or script names it (README.md's
//     browser list, the Tier 2 dispatch spec's audit table, the documents
//     whose links the release check follows); a deleted or renamed file
//     can break a link one of those documents holds.
//   replay: a changed file is something the Replay checks read: the static
//     geometry and camera audit, Replay motion against the base, renderer
//     performance and the painted browser-visual check. Each of them builds
//     its own page around the renderer (never App.tsx), so a change to the
//     app's own screens skips them and still runs typecheck, the offline
//     tests, the build and browser behavior.
//
//   browser: the browser specs a changed file can reach, split into the jobs
//     that run them (scripts/browserSuites.mjs). See browserReach below.
//
// "Something the Replay checks read" is the import graph of their entry
// points (scripts/importGraph.mjs), the files their package.json commands
// name (the exception lists and the layout fingerprint), plus the inputs no
// import names (fixtures, dependency locks, build configuration and these
// rules themselves). Type-only imports are not followed: TypeScript and
// esbuild erase them, so a file reached only through them (types.ts) runs no
// code in any check; typecheck, which every change runs, covers it. Tailwind
// scans components for class names, so a screen change can alter the
// generated stylesheet the renderer page also loads; that changes no Replay
// geometry and is not counted.
//
// Usage:
//   node scripts/ciChangeScope.mjs --files <file> [--github-output]
//     one changed file per line, as a path or as "status<TAB>path" with the
//     GitHub files API status (added, modified, removed, renamed, ...)
//   node scripts/ciChangeScope.mjs --base origin/main     (committed and uncommitted changes)
//   node scripts/ciChangeScope.mjs --all [--github-output]  (nightly and manual runs)

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { BROWSER_SPECS, browserShards } from './browserSuites.mjs';
import { importClosure } from './importGraph.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// What the Replay jobs run (package.json scripts and .github/workflows).
export const REPLAY_ENTRY_POINTS = [
  'scripts/auditReplayVisuals.mjs',
  'scripts/compareReplayCorpus.mjs',
  'scripts/replayCorpusSnapshot.mjs',
  'scripts/buildCorpusArchiveManifest.mjs',
  'scripts/checkRendererPerformance.mjs',
  'scripts/verifyBrowserVisual.mjs',
  'scripts/auditReplayBrowser.mjs'
];

// Inputs no import statement or command names. A path ending in "/" covers its folder.
export const REPLAY_FIXED_INPUTS = [
  'fixtures/',
  'public/',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'tailwind.config.cjs',
  'postcss.config.cjs',
  '.github/workflows/',
  'scripts/ciChangeScope.mjs',
  'scripts/importGraph.mjs'
];

// A checkout does not change while a scope is decided, so what is read from it is read once.
const perCheckout = read => {
  const known = new Map();
  return root => {
    if (!known.has(root)) known.set(root, read(root));
    return known.get(root);
  };
};
const importCache = perCheckout(() => new Map());

const REPOSITORY_FILE = /^[\w./-]+\.(?:mjs|cjs|js|ts|tsx|json|css)$/;

/** The repository files the package.json commands running a Replay entry point
 * name as arguments: `--exceptions tests/helpers/visualExceptions.mjs`, the
 * layout fingerprint. No import statement reaches them. */
export function replayCommandInputs(root = repoRoot) {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const inputs = new Set();
  for (const command of Object.values(scripts)) {
    if (!REPLAY_ENTRY_POINTS.some(entry => command.includes(entry))) continue;
    for (const word of command.split(/\s+/)) {
      if (REPOSITORY_FILE.test(word) && fs.existsSync(path.join(root, word))) inputs.add(word);
    }
  }
  return inputs;
}

const readReplaySurface = perCheckout(root => new Set([...importClosure(REPLAY_ENTRY_POINTS, root, { runtimeOnly: true, cache: importCache(root) }), ...replayCommandInputs(root)]));
export const replaySurface = (root = repoRoot) => readReplaySurface(root);

// The modules behind each `page` of a browser spec. A Library spec walks in
// through public Babel, but the app around the Library is only its door: the
// specs that open 'public' and 'internal' judge the door, and also walk through it.
export const BROWSER_PAGES = {
  internal: ['index.html', 'index.tsx'],
  public: ['index.html', 'publicApp/main.tsx'],
  library: ['components/library/Entry.tsx', 'components/library/Library.tsx', 'components/library/library.css', 'styles.css']
};

// What a spec with `tree: false` leaves out: the component that prepares and
// draws a tree, and the drawing's own styles. What only these reach (the
// renderer, the Replay compiler, the layout workers) is judged by the specs
// that look at the drawn tree.
export const TREE_DRAWING = ['components/AsyncTreeVisualizer.tsx', 'components/TreeVisualizer.tsx', 'components/renderer/relation-visuals.css'];

// What every browser spec runs on. A path ending in "/" covers its folder.
export const BROWSER_FIXED_INPUTS = [
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'tailwind.config.cjs',
  'postcss.config.cjs',
  '.github/',
  'scripts/ciChangeScope.mjs',
  'scripts/importGraph.mjs',
  'scripts/browserSuites.mjs',
  'scripts/runBrowserVerification.mjs',
  'scripts/checkBrowserShardReceipts.mjs',
  'scripts/buildVersionPlugin.mjs',
  'scripts/thirdPartyNoticesPlugin.mjs'
];

// Files here reach a browser only when a spec, the app it opens or a helper
// imports or names them. Vite's configuration also loads the parse server, but
// every spec answers /api/parse itself, and the offline tests run that server.
// A file anywhere else that no spec reaches is unknown, and runs every spec.
const OUTSIDE_BROWSER = ['api/', 'bench/', 'contractQualification/', 'derivationalDatabase/', 'docs/', 'fixtures/', 'scripts/', 'server/', 'tests/'];

const isRepositoryFile = (root, file) => fs.existsSync(path.join(root, file)) && fs.statSync(path.join(root, file)).isFile();
const underFolder = (file, folders) => folders.some(folder => folder.endsWith('/') ? file.startsWith(folder) : file === folder);

// The start of every string that names a file: 'fixtures/showcase/' + name,
// '../../fixtures/a.json', 'PRIVACY.md', 'captureReplayArtifact.mjs'.
const NAMED_PATH = /['"`](?:\.{0,2}\/)*([\w-][\w./-]*)/g;

/** What one browser spec can see change: `files` it reaches, and `folders` it
 * picks a file from by a name built at run time. It reaches its own imports, the
 * app it opens, and the files the spec, its helpers and its scripts name. */
export function browserReach(spec, root = repoRoot) {
  const cache = importCache(root);
  const follow = entries => importClosure(entries, root, { cache, runtimeOnly: true, without: spec.tree === false ? TREE_DRAWING : [] });
  const pages = BROWSER_PAGES[spec.page] ?? [];
  if (spec.page && !pages.length) throw Error(`${spec.file} opens an unknown page: ${spec.page}`);
  const files = follow([`tests/browser/${spec.file}`, ...pages]);
  const folders = new Set(spec.page ? ['public/'] : []);
  const tools = [...files].filter(file => /^(?:tests|scripts)\//.test(file) && SOURCE_FILE.test(file));
  for (const tool of tools) {
    for (const [, named] of fs.readFileSync(path.join(root, tool), 'utf8').matchAll(NAMED_PATH)) {
      const file = [named, `scripts/${named}`].find(candidate => isRepositoryFile(root, candidate));
      if (file) {
        for (const reached of SOURCE_FILE.test(file) ? follow([file]) : [file]) files.add(reached);
      } else if (/^(?:fixtures|docs)\//.test(named)) folders.add(named.slice(0, named.lastIndexOf('/') + 1));
    }
  }
  return { files, folders: [...folders] };
}

const browserReaches = perCheckout(root => BROWSER_SPECS.map(spec => ({ spec, ...browserReach(spec, root) })));

/** The browser specs a list of changes can affect, in manifest order. */
export function browserSpecsFor(changes, { root = repoRoot } = {}) {
  const reaches = browserReaches(root);
  // Reached only through imports TypeScript erases (types.ts): no code runs.
  const typesOnly = importClosure(Object.values(BROWSER_PAGES).flat(), root, { cache: importCache(root) });
  const selected = new Set();
  for (const { status, file } of changes) {
    if (underFolder(file, BROWSER_FIXED_INPUTS)) return BROWSER_SPECS;
    const reaching = reaches.filter(({ files, folders }) => files.has(file) || (!file.endsWith('.md') && underFolder(file, folders)));
    // A helper several specs share can change how any of them judges a page.
    if (file.startsWith('tests/helpers/') && reaching.length > 1) return BROWSER_SPECS;
    for (const { spec } of reaching) selected.add(spec);
    const known = reaching.length || file.endsWith('.md') || underFolder(file, OUTSIDE_BROWSER) || typesOnly.has(file)
      // Typecheck and the build fail while anything still imports a deleted module.
      || (status === 'removed' && /\.tsx?$/.test(file));
    if (!known) return BROWSER_SPECS;
  }
  return BROWSER_SPECS.filter(spec => selected.has(spec));
}

const SOURCE_FILE = /\.(?:mjs|cjs|js|ts|tsx)$/;
const MARKDOWN_NAME = /['"`]([\w./-]*\.md)['"`]/g;

// Every Markdown name a test or script spells out, by path and by file name
// (some scripts join a folder and a file name), so a match is conservative.
const markdownCheckInputs = perCheckout(root => {
  const names = new Set();
  for (const dir of ['tests', 'scripts']) {
    for (const file of fs.readdirSync(path.join(root, dir), { recursive: true })) {
      // These rules and their test name Markdown only as examples.
      if (!SOURCE_FILE.test(file) || file.includes('node_modules') || /(^|\/)ciChangeScope\.(test\.)?mjs$/.test(file)) continue;
      const source = fs.readFileSync(path.join(root, dir, file), 'utf8');
      for (const match of source.matchAll(MARKDOWN_NAME)) {
        const named = match[1];
        names.add(path.basename(named));
        if (named.startsWith('.')) names.add(path.relative(root, path.resolve(root, dir, path.dirname(file), named)).split(path.sep).join('/'));
        else names.add(named);
      }
    }
  }
  return names;
});

const parseLine = (line) => {
  const [status, file] = line.includes('\t') ? line.split('\t') : ['modified', line];
  return { status: status.trim(), file: file.trim() };
};

export function changeScope(changedFiles, { root = repoRoot } = {}) {
  const changes = changedFiles.map(line => line.trim() ? parseLine(line) : null).filter(Boolean);
  const files = changes.map(change => change.file);
  // An empty or truncated list (the files API stops at 3,000) is not trusted.
  if (files.length === 0 || files.length >= 3000) return { markdownOnly: false, replay: true, replayFiles: ['(file list not trusted)'], browser: BROWSER_SPECS };
  const checkedMarkdown = markdownCheckInputs(root);
  const markdownOnly = changes.every(({ status, file }) => file.endsWith('.md')
    && !['removed', 'renamed'].includes(status)
    && !checkedMarkdown.has(file) && !checkedMarkdown.has(path.basename(file)));
  const surface = replaySurface(root);
  const replayFiles = files.filter(file => surface.has(file)
    || REPLAY_FIXED_INPUTS.some(input => input.endsWith('/') ? file.startsWith(input) : file === input));
  return { markdownOnly, replay: replayFiles.length > 0, replayFiles, browser: browserSpecsFor(changes, { root }) };
}

const GIT_STATUS = { A: 'added', M: 'modified', D: 'removed', R: 'renamed', C: 'copied', T: 'changed' };

function changedSince(base) {
  const git = (...args) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' }).split('\n').filter(Boolean);
  // A rename lists both paths; each is reported as renamed.
  const fromDiff = (...range) => git('diff', '--name-status', ...range).flatMap(line => {
    const [code, ...paths] = line.split('\t');
    return paths.map(file => `${GIT_STATUS[code[0]] ?? 'changed'}\t${file}`);
  });
  return [...new Set([...fromDiff(`${base}...HEAD`), ...fromDiff('HEAD'),
    ...git('ls-files', '--others', '--exclude-standard').map(file => `added\t${file}`)])];
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { files: { type: 'string' }, base: { type: 'string' }, all: { type: 'boolean' }, 'github-output': { type: 'boolean' } } });
  if ([values.files, values.base, values.all].filter(Boolean).length !== 1) throw Error('Pass exactly one of --files, --base or --all.');
  const files = values.all ? [] : values.files ? fs.readFileSync(values.files, 'utf8').split('\n') : changedSince(values.base);
  const scope = changeScope(files);
  const count = files.filter(line => line.trim()).length;
  console.log(`${count} changed file(s); Markdown only: ${scope.markdownOnly}; Replay checks needed: ${scope.replay}`);
  const jobs = browserShards(scope.browser);
  console.log(`Browser specs needed: ${scope.browser.length} of ${BROWSER_SPECS.length}`);
  for (const { shard, image, specs } of jobs) console.log(`  ${image} (${shard}): ${specs.map(spec => spec.file).join(', ')}`);
  for (const file of scope.replayFiles.slice(0, 20)) console.log(`  Replay input: ${file}`);
  if (values['github-output']) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `markdown-only=${scope.markdownOnly}\nreplay=${scope.replay}\n`
      + `browser-specs=${scope.browser.map(spec => spec.file).join(',') || 'none'}\n`
      + `browser-jobs=${JSON.stringify(jobs.map(({ shard, image }) => ({ shard, image })))}\n`);
  }
}
