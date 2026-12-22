import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BROWSER_SPECS,
  browserShards,
  checkBrowserOwnership,
  checkShardReceipts,
  namedBrowserSpecs,
  requiredTestSummary,
  selectBrowserSuite
} from '../scripts/browserSuites.mjs';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transform } from 'esbuild';

const actual = BROWSER_SPECS.map(spec => spec.file);
const names = specs => specs.map(spec => spec.file);

test('a browser spec without an owner, or an owned spec that is missing, fails every suite', () => {
  assert.equal(selectBrowserSuite(actual).specs.length, actual.length);
  assert.throws(() => selectBrowserSuite([...actual, 'new-unowned.test.mjs']), /unowned: new-unowned/);
  assert.throws(() => selectBrowserSuite(actual.slice(1), 'ci:1'), new RegExp(`Missing: ${actual[0]}`));
  assert.throws(() => checkBrowserOwnership(actual, [...BROWSER_SPECS, BROWSER_SPECS[0]]), /repeats a spec/);
  assert.throws(() => selectBrowserSuite(actual, 'unknown'), /Unknown browser suite/);
  assert.throws(() => selectBrowserSuite(actual, 'ci:unknown'), /Unknown browser suite: ci:unknown/);
});

test('required browser coverage cannot pass with skipped, todo or unfinished tests', () => {
  const result = '# tests 6\n# pass 6\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';
  assert.deepEqual(requiredTestSummary(result), { tests: 6, pass: 6, fail: 0, cancelled: 0, skipped: 0, todo: 0 });
  assert.throws(() => requiredTestSummary(result.replace('# pass 6', '# pass 5').replace('# skipped 0', '# skipped 1')), /did not execute/);
  assert.throws(() => requiredTestSummary(result.replace('# pass 6', '# pass 5').replace('# todo 0', '# todo 1')), /did not execute/);
  assert.throws(() => requiredTestSummary(result.replace('# pass 6', '# pass 5').replace('# cancelled 0', '# cancelled 1')), /did not execute/);
  assert.throws(() => requiredTestSummary(result.replace('# pass 6\n', '')), /completed test denominator/);
  assert.throws(() => requiredTestSummary(result.replace('# tests 6', '# tests 7')), /completed test denominator/);
  assert.throws(() => requiredTestSummary('TAP version 13\n'), /completed test denominator/);
});

test('CI browser shards run each selected spec exactly once, on the runner it needs', () => {
  const selections = [BROWSER_SPECS, [...BROWSER_SPECS].reverse(), BROWSER_SPECS.slice(0, 1),
    BROWSER_SPECS.filter(spec => spec.runner === 'macos'),
    [...BROWSER_SPECS, { file: 'unweighted.test.mjs' }, { file: 'slow.test.mjs', ciSeconds: 5000 }]];
  for (const selection of selections) {
    const jobs = browserShards(selection);
    assert.deepEqual(jobs.flatMap(job => names(job.specs)).sort(), names(selection).sort());
    assert.deepEqual(jobs.map(job => job.shard), jobs.map((_, index) => String(index + 1)));
    for (const { image, specs } of jobs) {
      assert.ok(specs.length > 0);
      for (const spec of specs) assert.equal(image, spec.runner === 'macos' ? 'macos-15' : 'ubuntu-24.04', spec.file);
    }
  }
  // Every job computes the split for itself, so the order of the list cannot matter.
  assert.deepEqual(browserShards(selections[1]), browserShards());
  assert.deepEqual(browserShards([]), []);
  // A small selection does not queue for as many macOS runners as the full gate.
  const mac = specs => browserShards(specs).filter(job => job.runner === 'macos').length;
  assert.equal(mac([BROWSER_SPECS.find(spec => spec.runner === 'macos')]), 1);
  assert.ok(mac(BROWSER_SPECS) > 1);
});

test('the shard and receipt commands read the selection the scope job wrote', () => {
  assert.deepEqual(namedBrowserSpecs(names(BROWSER_SPECS).reverse().join(',')), BROWSER_SPECS);
  assert.equal(namedBrowserSpecs(undefined), BROWSER_SPECS);
  assert.throws(() => namedBrowserSpecs('gone.test.mjs'), /not a set of owned specs/);
  assert.throws(() => namedBrowserSpecs('none'), /not a set of owned specs/);
  assert.throws(() => namedBrowserSpecs(`${actual[0]},${actual[0]}`), /not a set of owned specs/);
});

const passingReceipt = ({ shard, specs }) => ({
  suite: `ci:${shard}`, required: specs, exitCode: 0, signal: null, error: null,
  testSummary: { tests: 3, pass: 3, fail: 0, cancelled: 0, skipped: 0, todo: 0 }
});

test('shard receipts pass only when they ran the selection, each spec once', () => {
  const good = browserShards().map(passingReceipt);
  assert.deepEqual(checkShardReceipts(actual, good), { shards: good.length, specs: actual.length });
  const few = BROWSER_SPECS.filter(spec => spec.owner === 'application');
  assert.deepEqual(checkShardReceipts(actual, browserShards(few).map(passingReceipt), few), { shards: browserShards(few).length, specs: few.length });
  assert.throws(() => checkShardReceipts(actual, browserShards(few).map(passingReceipt)), /not run by any shard/);
  const [first, last] = [good[0], good.at(-1)], middle = good.slice(1, -1);
  const lastFirstSpec = last.required[0].file;
  assert.throws(() => checkShardReceipts(actual, [first, ...middle]), new RegExp(`no receipt for ${last.suite}[\\s\\S]*not run by any shard: ${lastFirstSpec}`));
  const leftOut = { ...last, required: last.required.slice(1) };
  assert.throws(() => checkShardReceipts(actual, [first, ...middle, leftOut]), new RegExp(`${last.suite} ran[\\s\\S]*not run by any shard: ${lastFirstSpec}`));
  const overlap = { ...last, required: [...last.required, first.required[0]] };
  assert.throws(() => checkShardReceipts(actual, [first, ...middle, overlap]), new RegExp(`run by more than one shard: ${first.required[0].file}`));
  assert.throws(() => checkShardReceipts(actual, [...good, { ...first, suite: 'full' }]), /unexpected receipt for full/);
  assert.throws(() => checkShardReceipts(actual, [first, ...good]), new RegExp(`two receipts for ${first.suite}`));
  for (const broken of [{ exitCode: 1 }, { error: `Error: Browser ${last.suite} failed` },
    { testSummary: { ...last.testSummary, pass: 2, skipped: 1 } }, { testSummary: null }]) {
    assert.throws(() => checkShardReceipts(actual, [first, ...middle, { ...last, ...broken }]), new RegExp(`${last.suite} did not pass`));
  }
});

test('the receipt check reads the latest attempt of each shard and fails on a missing shard', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'babel-shard-receipts-'));
  const script = fileURLToPath(new URL('../scripts/checkBrowserShardReceipts.mjs', import.meta.url));
  const put = async (name, receipt) => {
    await mkdir(path.join(dir, name));
    await writeFile(path.join(dir, name, 'receipt.json'), JSON.stringify(receipt));
  };
  const run = () => spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
  try {
    const jobs = browserShards(), last = jobs.at(-1);
    for (const job of jobs.slice(0, -1)) await put(`browser-receipt-${job.shard}-1`, passingReceipt(job));
    assert.match(run().stderr, new RegExp(`no receipt for ci:${last.shard}`));
    await put(`browser-receipt-${last.shard}-1`, { ...passingReceipt(last), exitCode: 1, error: 'Error: failed' });
    assert.equal(run().status, 1);
    await put(`browser-receipt-${last.shard}-2`, passingReceipt(last));
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`${jobs.length} shards ran all ${BROWSER_SPECS.length} selected browser specs, each exactly once`));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const source = read('public/browser-support.js');

// Runs the script as a browser would, in a context holding only what it may read.
const run = (remove = []) => {
  const appended = [];
  const element = tag => ({
    tag, children: [], attributes: {}, ...(tag === 'script' ? { noModule: false } : {}),
    setAttribute(name, value) { this.attributes[name] = value; },
    appendChild(child) { this.children.push(child); return child; }
  });
  const root = { appendChild: child => { appended.push(child); return child; } };
  const context = {
    Intl: { Segmenter: Intl.Segmenter },
    structuredClone,
    Array: { prototype: { at: Array.prototype.at } },
    Object: { hasOwn: Object.hasOwn },
    ResizeObserver: class {},
    document: {
      createElement: element,
      createTextNode: text => ({ text }),
      getElementById: id => (id === 'root' ? root : null)
    }
  };
  for (const feature of remove) {
    if (feature === 'JavaScript modules') context.document.createElement = tag => {
      const node = element(tag); delete node.noModule; return node;
    };
    else if (feature === 'Intl.Segmenter') delete context.Intl.Segmenter;
    else if (feature === 'Array.prototype.at') delete context.Array.prototype.at;
    else if (feature === 'Object.hasOwn') delete context.Object.hasOwn;
    else delete context[feature];
  }
  Object.defineProperty(context, 'navigator', {
    get() { throw new Error('Browser support must depend on features alone'); }
  });
  context.window = context;
  vm.runInNewContext(source, context);
  const text = node => node.text ?? node.children.map(text).join(' ');
  return { missing: [...context.__BABEL_UNSUPPORTED__], notice: appended[0], text: appended.map(text).join(' ') };
};

const FEATURES = ['JavaScript modules', 'Intl.Segmenter', 'structuredClone', 'Array.prototype.at', 'Object.hasOwn', 'ResizeObserver'];

test('a browser with every required feature loads the app and sees no message', () => {
  const result = run();
  assert.deepEqual(result.missing, []);
  assert.equal(result.notice, undefined);
});

for (const feature of FEATURES) {
  test(`a browser without ${feature} gets a plain message naming it instead of the app`, () => {
    const result = run([feature]);
    assert.deepEqual(result.missing, [feature]);
    assert.equal(result.notice.attributes.role, 'alert');
    assert.match(result.text, /Babel needs a newer browser\./);
    assert.match(result.text, /current version of Chrome, Edge, Firefox or Safari/);
    assert.match(result.text, new RegExp(`This browser is missing: ${feature.replace(/\./g, '\\.')}\\.`));
  });
}

test('several missing features are all named', () => {
  assert.match(run(['structuredClone', 'Intl.Segmenter']).text, /missing: Intl\.Segmenter, structuredClone\./);
});

test('the check parses in browsers too old to run the app: ES5 only', async () => {
  const { code } = await transform(source, { target: 'es5', minify: true });
  assert.doesNotMatch(code, /=>|`|\b(?:let|const|class)\b|\?\.|\?\?/);
});

test('the page runs the browser check after the root and before the module bundle', () => {
  const html = read('index.html');
  const check = html.indexOf('<script src="/browser-support.js"></script>');
  assert(check > html.indexOf('<div id="root"></div>'), 'the check runs after #root exists');
  assert(check < html.indexOf('<script type="module" src="/index.tsx">'), 'and before the app');
});
