import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { describe, it } from 'node:test';
import { browserReach, browserSpecsFor, changeScope, replaySurface, replayCommandInputs, REPLAY_ENTRY_POINTS } from '../scripts/ciChangeScope.mjs';
import { BROWSER_SPECS } from '../scripts/browserSuites.mjs';
import { importClosure, isTypeOnlyImport } from '../scripts/importGraph.mjs';

// The Replay half of a scope; the browser half has its own tests below.
const replayScope = files => { const { markdownOnly, replay, replayFiles } = changeScope(files); return { markdownOnly, replay, replayFiles }; };

describe('CI change scope', () => {
  const surface = replaySurface();

  it('does not follow type-only imports, which run no code', () => {
    for (const statement of ["import type { A } from './a'", "import type * as ns from './a'", "import type A from './a'",
      "export type { A } from './a'", "import { type A, type B } from './a'", "export { type A } from './a'", "import {\n  type A,\n} from './a'"]) {
      assert.equal(isTypeOnlyImport(statement), true, statement);
    }
    for (const statement of ["import { A } from './a'", "import { type A, b } from './a'", "import A, { type B } from './a'",
      "import * as ns from './a'", "export * from './a'", "export { A } from './a'", "import { type } from './a'", "import './a'"]) {
      assert.equal(isTypeOnlyImport(statement), false, statement);
    }
    // TypeScript erases these imports only while tsconfig keeps its default
    // module syntax; verbatimModuleSyntax or preserveValueImports would keep
    // `import { type A } from './a'` as a side-effect import of './a'.
    const { compilerOptions } = JSON.parse(fs.readFileSync('tsconfig.json', 'utf8'));
    assert.equal(compilerOptions.verbatimModuleSyntax, undefined);
    assert.equal(compilerOptions.preserveValueImports, undefined);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'import-graph-'));
    try {
      fs.writeFileSync(path.join(root, 'entry.ts'), "import type { A } from './typeOnly.ts';\nimport { type B } from './inlineTypeOnly.ts';\nimport { type C, d } from './mixed.ts';\nimport { e } from './value.ts';\nexport type { F } from './reexportedType.ts';\n");
      for (const file of ['typeOnly', 'inlineTypeOnly', 'mixed', 'value', 'reexportedType']) fs.writeFileSync(path.join(root, `${file}.ts`), 'export {};\n');
      assert.deepEqual([...importClosure(['entry.ts'], root)].sort(), ['entry.ts', 'inlineTypeOnly.ts', 'mixed.ts', 'reexportedType.ts', 'typeOnly.ts', 'value.ts']);
      assert.deepEqual([...importClosure(['entry.ts'], root, { runtimeOnly: true })].sort(), ['entry.ts', 'mixed.ts', 'value.ts']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
    // The parse contract and the Replay plan types hold no code; the Replay
    // checks reach them through type-only imports alone, so a change there
    // is covered by typecheck and the offline tests, not by the Replay jobs.
    for (const file of ['types.ts', 'replay/types.ts', 'relationLinks.ts']) {
      assert.ok(!importClosure(REPLAY_ENTRY_POINTS, '.', { runtimeOnly: true }).has(file), `${file} is reached only through type-only imports`);
      assert.ok(importClosure(REPLAY_ENTRY_POINTS, '.').has(file), `${file} is reached when type-only imports count`);
      assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /^export\s+(?:const|let|var|function|class|enum|default|async)\b/m, `${file} holds no code`);
    }
    assert.deepEqual(replayScope(['types.ts', 'publicApp/PublicApp.tsx']), { markdownOnly: false, replay: false, replayFiles: [] });
  });

  it('follows the Replay checks into the engine, renderer and their workers', () => {
    for (const file of ['replay/replayCompiler.ts', 'replay/replay.worker.ts', 'replay/plaqueLayout.worker.ts',
      'components/TreeVisualizer.tsx', 'components/renderer/relation-visuals.css', 'styles.css',
      'server/babelParser/spellout.js', 'tests/helpers/motionExceptions.mjs', 'replay/stageCamera.ts']) {
      assert.ok(surface.has(file), `${file} is read by a Replay check`);
    }
  });

  it('counts only the test helpers the Replay checks import or name on their command lines', () => {
    // Imported by the audits, named by verify:replay-offline, or the comparison's exception list.
    for (const file of ['tests/helpers/visualRules.mjs', 'tests/helpers/cameraInvariants.mjs', 'tests/helpers/layoutSnapshot.mjs',
      'tests/helpers/findings.mjs', 'tests/helpers/visualFrames.mjs', 'tests/helpers/cameraTrace.mjs', 'tests/helpers/replayInvariantCorpus.mjs',
      'tests/helpers/visualExceptions.mjs', 'tests/helpers/cameraExceptions.mjs', 'tests/helpers/motionExceptions.mjs',
      'tests/helpers/browserVisualExceptions.mjs', 'scripts/visualAudit/geometry.mjs']) {
      assert.equal(changeScope([file]).replay, true, `${file} is read by a Replay check`);
    }
    assert.ok(replayCommandInputs().has('tests/helpers/visualExceptions.mjs'), 'verify:replay-offline names its exception list');
    assert.ok(replayCommandInputs().has('fixtures/replay-snapshots/fixture-layout.json'), 'verify:replay-offline names the layout fingerprint');
    // Read by offline tests only (tests/uiContrast.test.mjs), never by a Replay check.
    assert.deepEqual(replayScope(['tests/helpers/uiContrastPairs.mjs']), { markdownOnly: false, replay: false, replayFiles: [] });
    assert.equal(changeScope(['tests/helpers/spelloutPayload.mjs', 'tests/helpers/browserTreeBank.mjs']).replay, false);
  });

  it('keeps every helper a Replay check spells out, however the check loads it', () => {
    // A check that names a helper in a string (an import, a dynamic import, a
    // root-relative module name or a command argument) reads it; the import
    // graph must have followed each such name, whatever form it took.
    const named = new Set();
    for (const file of surface) {
      if (!/\.(?:mjs|cjs|js|ts|tsx)$/.test(file)) continue;
      for (const match of fs.readFileSync(file, 'utf8').matchAll(/['"`][\w./-]*?helpers\/([\w-]+\.mjs)['"`]/g)) named.add(`tests/helpers/${match[1]}`);
    }
    for (const input of replayCommandInputs()) if (input.startsWith('tests/helpers/')) named.add(input);
    assert.ok(named.size >= 10, `the Replay checks name helpers: ${[...named].join(', ')}`);
    for (const file of named) assert.ok(surface.has(file), `${file} is named by a Replay check but left out of its scope`);
  });

  it('leaves out the app screens the Replay checks never load', () => {
    for (const file of ['App.tsx', 'index.tsx', 'components/ModelControls.tsx', 'components/TreeBankView.tsx',
      'components/FailurePanel.tsx', 'hooks/useTreeBank.ts', 'services/parseService.ts']) {
      assert.ok(!surface.has(file), `${file} is outside the Replay checks`);
    }
  });

  it('names entry points that exist', () => {
    for (const file of REPLAY_ENTRY_POINTS) assert.ok(fs.existsSync(file), file);
  });

  it('skips everything for Markdown and only the Replay checks for app screens', () => {
    assert.deepEqual(replayScope(['ROADMAP.md', 'docs/verification.md']), { markdownOnly: true, replay: false, replayFiles: [] });
    assert.deepEqual(replayScope(['App.tsx', 'components/ModelControls.tsx']), { markdownOnly: false, replay: false, replayFiles: [] });
    assert.equal(changeScope(['App.tsx', 'replay/stageCamera.ts']).replay, true);
    assert.equal(changeScope(['fixtures/normalized/mia-laughed.json']).replay, true);
    assert.equal(changeScope(['package-lock.json']).replay, true);
    assert.equal(changeScope(['.github/workflows/ci.yml']).replay, true);
  });

  it('leaves the research screenshots out of every CI checkout', () => {
    for (const workflow of fs.readdirSync('.github/workflows').filter(name => name.endsWith('.yml'))) {
      const steps = fs.readFileSync(`.github/workflows/${workflow}`, 'utf8').split(/\n(?=\s+- (?:name|uses):)/);
      for (const step of steps.filter(step => step.includes('uses: actions/checkout@'))) {
        assert.match(step, /sparse-checkout: \|\n\s+\/\*\n\s+!\/docs\/research\/assets\/\n\s+sparse-checkout-cone-mode: false/, `${workflow}: ${step.trim().split('\n')[0]}`);
      }
    }
  });

  it('restores the browser caches the nightly browser run saves, under the same keys', () => {
    // renderer-performance.yml has no nightly run of its own, so the caches it
    // restores are the ones browser-verification.yml saves from main. The paths
    // and keys must stay identical, and the performance job must only restore:
    // a partial cache it saved under these keys would shadow main's complete
    // one for the pull request's browser shards.
    const cacheSteps = workflow => [...fs.readFileSync(`.github/workflows/${workflow}`, 'utf8').matchAll(/uses: (actions\/cache(?:\/restore|\/save)?)@[^\n]*\n\s+with:\n\s+path: ([^\n]+)\n\s+key: ([^\n]+)/g)]
      .map(([, action, cachePath, key]) => ({ action, path: cachePath, key }));
    const saved = cacheSteps('browser-verification.yml').filter(step => step.action !== 'actions/cache/save');
    const restored = cacheSteps('renderer-performance.yml');
    assert.equal(restored.length, 2, 'the performance job restores the browser downloads and the system packages');
    for (const step of restored) {
      assert.equal(step.action, 'actions/cache/restore');
      assert.ok(saved.some(other => other.path === step.path && other.key === step.key), `browser-verification.yml saves ${step.path} under ${step.key}`);
    }
  });

  it('runs the checks for Markdown a check reads, deletes or renames', () => {
    for (const file of ['README.md', 'docs/design/visual-relations-tier2-shape-dispatch-spec.md',
      'THIRD_PARTY_NOTICES.md', 'docs/research/relation-orchard/index.md']) {
      assert.equal(changeScope([file]).markdownOnly, false, file);
    }
    assert.equal(changeScope(['removed\tdocs/verification.md']).markdownOnly, false);
    assert.equal(changeScope(['renamed\tdocs/new.md', 'renamed\tdocs/old.md']).markdownOnly, false);
    assert.equal(changeScope(['modified\tROADMAP.md', 'added\tdocs/notes.md']).markdownOnly, true);
  });

  it('runs everything when the file list cannot be trusted', () => {
    assert.equal(changeScope([]).replay, true);
    assert.equal(changeScope([]).browser, BROWSER_SPECS);
    assert.equal(changeScope(Array.from({ length: 3000 }, (_, index) => `docs/${index}.md`)).markdownOnly, false);
  });
});

describe('browser specs a change needs', () => {
  const changed = (...lines) => browserSpecsFor(lines.map(line => {
    const [status, file] = line.includes('\t') ? line.split('\t') : ['modified', line];
    return { status, file };
  })).map(spec => spec.file);
  const all = BROWSER_SPECS.map(spec => spec.file);
  const onMac = files => files.filter(file => BROWSER_SPECS.find(spec => spec.file === file).runner === 'macos');
  const library = all.filter(file => file.startsWith('library'));

  it('starts no browser for a file no browser loads', () => {
    for (const file of ['server/index.js', 'server/parseAllowance.js', 'api/parse.js', 'docs/verification.md', 'README.md', 'PRIVACY.md', 'tests/parseApi.test.mjs',
      'tests/helpers/visualExceptions.mjs', 'fixtures/replay-snapshots/fixture-layout.json', 'relationLinks.ts', 'contractQualification/index.json']) {
      assert.deepEqual(changed(file), [], file);
    }
  });

  it('runs every Library spec for the Library, and no renderer spec', () => {
    const specs = changed('components/library/scene/hand.ts');
    assert.deepEqual(library.filter(file => !specs.includes(file)), []);
    assert.ok(!specs.includes('trajectoryLabelClearance.test.mjs'));
    // Both apps contain the Library.
    assert.ok(specs.includes('publicLaunch.test.mjs') && specs.includes('appWorkflow.test.mjs'));
  });

  it('runs the renderer specs for the renderer, and only the Library specs that look at a drawn tree', () => {
    for (const file of ['replay/replayCompiler.ts', 'components/TreeVisualizer.tsx', 'components/renderer/trajectoryRefinements.ts', 'components/renderer/relation-visuals.css']) {
      const specs = changed(file);
      const drawing = BROWSER_SPECS.filter(spec => spec.owner === 'renderer' && browserReach(spec).files.has('components/TreeVisualizer.tsx'));
      assert.ok(drawing.length > 5 && drawing.every(spec => specs.includes(spec.file)), file);
      assert.deepEqual(onMac(specs), BROWSER_SPECS.filter(spec => spec.runner === 'macos' && spec.tree !== false).map(spec => spec.file), file);
    }
  });

  it('runs the app specs on Linux alone for the app around the Library', () => {
    for (const [file, spec] of [['publicApp/PublicApp.tsx', 'publicLaunch.test.mjs'], ['services/pendingParses.ts', 'publicParses.test.mjs'], ['App.tsx', 'appWorkflow.test.mjs']]) {
      const specs = changed(file);
      assert.ok(specs.includes(spec), file);
      assert.deepEqual(onMac(specs), [], file);
    }
  });

  it('runs the specs that name a changed fixture or script, however they spell it', () => {
    assert.deepEqual(changed('fixtures/movement/displayed-endpoints.json'), ['movementEndpointAttachment.test.mjs', 'reviewCompatibility.test.mjs']);
    // Read as 'fixtures/showcase/' + name.
    assert.ok(changed('fixtures/showcase/agreement-and-case.json').includes('libraryCatalogue.test.mjs'));
    // Run by its file name alone.
    assert.ok(changed('scripts/captureReplayArtifact.mjs').includes('captureHarness.test.mjs'));
    assert.deepEqual(changed('tests/browser/libraryRooms.test.mjs'), ['libraryRooms.test.mjs']);
    assert.ok(changed('public/library/hair.webp').includes('libraryRooms.test.mjs'));
  });

  it('runs every spec for what they all share, and for a file it does not know', () => {
    for (const file of ['package-lock.json', '.github/workflows/browser-verification.yml', 'vite.config.ts', 'scripts/browserSuites.mjs',
      'tests/helpers/libraryBrowser.mjs', 'tests/helpers/browserTestServer.mjs', 'components/unheardOf.ts', 'somewhere/new.txt']) {
      assert.deepEqual(changed('README.md', file), all, file);
    }
  });

  it('needs no browser for a deleted module, whose importers are changed too', () => {
    assert.deepEqual(changed('removed\tcomponents/gone.ts'), []);
    assert.deepEqual(changed('removed\tcomponents/gone.css'), all);
  });
});

// A sharded CI check is judged as one run, so its shards and the job that merges
// them must run one Node.js release. The corpus comparison refuses shards whose
// harness (Node.js version included) differs, and runner images cache different
// Node.js 24 releases while a new image rolls out (run 41217284184: shard 2 ran
// 24.22.0, shard 1 and the merge 24.22.1). The scope job resolves the release
// once and every sharded or merging job installs exactly that one.
const workflow = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const jobs = new Map(workflow.slice(workflow.indexOf('\njobs:\n')).split(/\n(?=  [a-z][a-z-]*:\n)/).slice(1)
  .map(block => [/^ {2}([a-z][a-z-]*):/.exec(block)[1], block]));
const needs = block => {
  const value = /\n {4}needs: (.+)\n/.exec(block)?.[1] ?? '';
  return value.replace(/^\[|\]$/g, '').split(',').map(name => name.trim()).filter(Boolean);
};
const sharded = [...jobs].filter(([, block]) => /--shard |--merge /.test(block)).map(([name]) => name).sort();
const RESOLVED = '${{ needs.scope.outputs.node-version }}';

test('every sharded or merging CI job runs the one Node.js release the scope job resolves', () => {
  const scope = jobs.get('scope') ?? '';
  assert.match(scope, /\n {6}node-version: \$\{\{ steps\.node\.outputs\.node-version \}\}\n/, 'scope publishes the release it resolved');
  assert.match(scope, /\n {8}id: node\n[\s\S]*?\n {10}node-version: 24\.x\n {10}check-latest: true\n/, 'scope resolves the newest Node.js 24 once');
  assert.deepEqual(sharded, ['corpus-motion', 'corpus-motion-shard', 'replay-offline', 'replay-offline-shard']);
  for (const name of sharded) {
    const block = jobs.get(name);
    assert(needs(block).includes('scope'), `${name} needs scope`);
    const versions = [...block.matchAll(/node-version: (.+)/g)].map(match => match[1].trim());
    assert.deepEqual(versions, [RESOLVED], `${name} installs the resolved release, not a range`);
  }
  // Only the shards decide whether to run; a merge runs exactly when its shards
  // succeeded, so a skipped shard skips its merge.
  for (const name of ['replay-offline-shard', 'corpus-motion-shard']) {
    assert.match(jobs.get(name), /\n {4}if: needs\.scope\.outputs\.replay == 'true'\n/, `${name} runs only when the change can affect Replay`);
  }
});

test('the required check accounts for every CI job, and only Replay jobs skip for a non-Replay change', () => {
  const verify = jobs.get('verify');
  assert.deepEqual(needs(verify).sort(), [...jobs.keys()].filter(name => name !== 'verify').sort(), 'verify needs every other job');
  const replayJobs = JSON.parse(/const replayJobs = new Set\((\[[^\]]*\])\)/.exec(verify)?.[1] ?? 'null');
  assert.deepEqual(replayJobs?.sort(), sharded, 'the jobs that may skip for a non-Replay change are exactly the Replay jobs');
});

test('the offline shard matrix, its job name, its shard and the partition check agree on one shard count', () => {
  const block = jobs.get('offline-tests');
  const matrix = JSON.parse(/\n {8}shard: (\[[\d, ]+\])\n/.exec(block)?.[1] ?? 'null'), total = matrix?.length;
  assert.deepEqual(matrix, Array.from({ length: total }, (_, index) => index + 1));
  const counts = [/name: .*matrix\.shard \}\}\/(\d+)\)/.exec(block), /ciTestShard\.mjs .*matrix\.shard \}\}\/(\d+) /.exec(block),
    /ciTestShard\.mjs --check (\d+) /.exec(workflow)].map(match => Number(match?.[1]));
  assert.deepEqual(counts, [total, total, total]);
});

test('each Replay shard matrix, its job name, its shard flag and its merge agree on one shard count', () => {
  for (const [shardJob, mergeJob] of [['replay-offline-shard', 'replay-offline'], ['corpus-motion-shard', 'corpus-motion']]) {
    const block = jobs.get(shardJob), merge = jobs.get(mergeJob);
    const matrix = JSON.parse(/\n {8}shard: (\[[\d, ]+\])\n/.exec(block)?.[1] ?? 'null');
    const total = matrix?.length;
    assert.deepEqual(matrix, Array.from({ length: total }, (_, index) => index + 1), `${shardJob} lists shards 1..N`);
    assert.match(block, new RegExp(`\\n {4}name: .*\\(\\$\\{\\{ matrix\\.shard \\}\\}/${total}\\)\\n`), `${shardJob} names ${total} shards`);
    assert.match(block, new RegExp(`--shard \\$\\{\\{ matrix\\.shard \\}\\}/${total} `), `${shardJob} runs shard I/${total}`);
    const merged = [...merge.matchAll(/--merge "[^"]*-(\d+)\.json"/g)].map(match => Number(match[1]));
    assert.deepEqual(merged, matrix, `${mergeJob} merges every shard once`);
  }
});
