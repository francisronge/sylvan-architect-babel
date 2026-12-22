import { readdir } from 'node:fs/promises';

// Every native-browser file has one owner. The fast renderer gate is a subset;
// the full gate includes application, atlas, and cross-engine evidence.
//
// `page` is what a spec opens (BROWSER_PAGES in scripts/ciChangeScope.mjs): the
// internal app, public Babel or the Library; a spec without one mounts the
// modules it imports. `tree: false` marks a spec about
// the Library's rooms and paper: it may open a drawn tree on the way, but
// judges nothing the tree drawing decides. scripts/ciChangeScope.mjs derives
// from both which changes a spec can see.
export const BROWSER_SPECS = [
  { file: 'movementEndpointAttachment.test.mjs', owner: 'renderer', focused: true, ciSeconds: 21 },
  { file: 'trajectoryLabelClearance.test.mjs', owner: 'renderer', focused: true, ciSeconds: 14 },
  { file: 'connectorTextMask.test.mjs', owner: 'renderer', focused: true, ciSeconds: 7 },
  { file: 'featureComposition.test.mjs', owner: 'renderer', focused: true, ciSeconds: 61 },
  { file: 'plaqueClearance.test.mjs', owner: 'renderer', focused: true, ciSeconds: 44 },
  { file: 'operatorBindingComposition.test.mjs', owner: 'renderer', focused: true, ciSeconds: 5 },
  { file: 'relationMarksInView.test.mjs', owner: 'renderer', ciSeconds: 11 },
  { file: 'relationInkObstacles.test.mjs', owner: 'renderer', ciSeconds: 1 },
  { file: 'relationEmphasis.test.mjs', owner: 'renderer', ciSeconds: 9 },
  { file: 'relationOutcomePaint.test.mjs', owner: 'renderer', ciSeconds: 34 },
  { file: 'thetaGridHistory.test.mjs', owner: 'renderer', ciSeconds: 6 },
  { file: 'tier2ProductionRecipes.test.mjs', owner: 'atlas', ciSeconds: 53 },
  { file: 'appWorkflow.test.mjs', owner: 'application', page: 'internal', ciSeconds: 145 },
  { file: 'rendererCloseout.test.mjs', owner: 'application', page: 'internal', ciSeconds: 18 },
  { file: 'viewErrorBoundary.test.mjs', owner: 'application', ciSeconds: 1 },
  { file: 'publicLaunch.test.mjs', owner: 'application', page: 'public', ciSeconds: 115 },
  { file: 'publicParses.test.mjs', owner: 'application', page: 'public', ciSeconds: 90 },
  { file: 'publicTreeBank.test.mjs', owner: 'application', page: 'library', tree: false, runner: 'macos', ciSeconds: 60 },
  { file: 'libraryRooms.test.mjs', owner: 'application', page: 'library', tree: false, runner: 'macos', ciSeconds: 141 },
  { file: 'libraryCopies.test.mjs', owner: 'application', page: 'library', runner: 'macos', ciSeconds: 130 },
  { file: 'librarySpread.test.mjs', owner: 'application', page: 'library', runner: 'macos', ciSeconds: 170 },
  { file: 'libraryPrint.test.mjs', owner: 'application', page: 'library', runner: 'macos', ciSeconds: 47 },
  { file: 'libraryMotion.test.mjs', owner: 'application', page: 'library', tree: false, runner: 'macos', ciSeconds: 60 },
  { file: 'libraryCatalogue.test.mjs', owner: 'application', page: 'library', tree: false, runner: 'macos', ciSeconds: 259 },
  { file: 'libraryWriting.test.mjs', owner: 'application', page: 'library', tree: false, runner: 'macos', ciSeconds: 140 },
  { file: 'libraryExports.test.mjs', owner: 'application', page: 'library', runner: 'macos', ciSeconds: 82 },
  { file: 'reviewCompatibility.test.mjs', owner: 'compatibility', ciSeconds: 14 },
  { file: 'captureHarness.test.mjs', owner: 'capture', page: 'internal', ciSeconds: 15 }
];

// CI runs the specs a change can reach as parallel jobs, one per shard
// (`--suite ci:<shard>`). A deterministic greedy split over `ciSeconds` (each
// spec's approximate seconds on its CI runner, measured from its test
// durations) assigns every selected spec to exactly one shard, so the shards
// together run the selection once; checkShardReceipts confirms that from the
// receipts the jobs wrote. The weights only balance the shards and choose how
// many there are: a stale or missing weight never drops a spec.
// The Library's 3D room needs a graphics chip, which only the macOS runners
// have, so its specs have shards of their own, numbered after the Linux ones.
// Few macOS runners exist, so a small selection takes fewer of them. Specs on
// Linux share a runner's four cores two at a time; the macOS ones, which time
// the room's own frames, run alone.
export const BROWSER_CI_RUNNERS = {
  linux: { image: 'ubuntu-24.04', shards: 3, concurrency: 2 },
  macos: { image: 'macos-15', shards: 3, concurrency: 1 }
};
const SHARD_SECONDS = 200;

const runnerOf = spec => spec.runner ?? 'linux';

function balanced(specs, count) {
  const shards = Array.from({ length: count }, () => ({ specs: [], seconds: 0 }));
  const ordered = [...specs].sort((a, b) => (b.ciSeconds ?? 1) - (a.ciSeconds ?? 1) || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  for (const spec of ordered) {
    const lightest = shards.reduce((best, shard) => shard.seconds < best.seconds ? shard : best);
    lightest.specs.push(spec);
    lightest.seconds += spec.ciSeconds ?? 1;
  }
  return shards.map(shard => shard.specs);
}

/** The CI jobs that run `specs`: `{ shard, runner, image, concurrency, specs }`
 * each, numbered from 1. No specs, no jobs. */
export function browserShards(specs = BROWSER_SPECS) {
  return Object.entries(BROWSER_CI_RUNNERS).flatMap(([runner, { image, shards, concurrency }]) => {
    const own = specs.filter(spec => runnerOf(spec) === runner);
    const seconds = own.reduce((sum, spec) => sum + (spec.ciSeconds ?? 1), 0) / concurrency;
    const count = Math.min(shards, own.length, Math.ceil(seconds / SHARD_SECONDS));
    return balanced(own, count).map(files => ({ runner, image, concurrency, specs: files }));
  }).map((job, index) => ({ shard: String(index + 1), ...job }));
}

/** The specs named by a comma-separated list, or every spec without one. */
export function namedBrowserSpecs(list, specs = BROWSER_SPECS) {
  if (!list) return specs;
  const names = list.split(',');
  const unknown = names.filter(name => !specs.some(spec => spec.file === name));
  if (unknown.length || new Set(names).size !== names.length) throw new Error(`Browser selection is not a set of owned specs: ${list}`);
  return specs.filter(spec => names.includes(spec.file));
}

export function checkBrowserOwnership(actualFiles, specs = BROWSER_SPECS) {
  const declared = specs.map(spec => spec.file);
  const actual = actualFiles.filter(file => file.endsWith('.test.mjs')).sort();
  if (new Set(declared).size !== declared.length) throw new Error('Browser manifest repeats a spec.');
  const missing = declared.filter(file => !actual.includes(file));
  const unowned = actual.filter(file => !declared.includes(file));
  if (missing.length || unowned.length) throw new Error(`Browser suite ownership is incomplete. Missing: ${missing.join(', ') || 'none'}; unowned: ${unowned.join(', ') || 'none'}`);
}

/** The specs of one suite and how many files it runs at once. `selected`
 * narrows the CI shards to the specs a change can reach. */
export function selectBrowserSuite(actualFiles, suite = 'full', selected = BROWSER_SPECS) {
  checkBrowserOwnership(actualFiles);
  if (suite.startsWith('ci:')) {
    const job = browserShards(selected).find(({ shard }) => shard === suite.slice(3));
    if (!job) throw new Error(`Unknown browser suite: ${suite}`);
    return { specs: job.specs, concurrency: job.concurrency };
  }
  if (!['full', 'renderer', 'compatibility'].includes(suite)) throw new Error(`Unknown browser suite: ${suite}`);
  return { concurrency: 1,
    specs: BROWSER_SPECS.filter(spec => suite === 'full' || (suite === 'renderer' ? spec.focused : spec.owner === 'compatibility')) };
}

/** Throws unless the CI shard jobs' receipts together ran `selected`: one
 * passing receipt per shard, each running exactly its shard's specs, and every
 * selected spec run by exactly one shard. */
export function checkShardReceipts(actualFiles, receipts, selected = BROWSER_SPECS) {
  checkBrowserOwnership(actualFiles);
  const jobs = browserShards(selected);
  const problems = [];
  const bySuite = new Map();
  for (const receipt of receipts) {
    if (!jobs.some(({ shard }) => receipt.suite === `ci:${shard}`)) problems.push(`unexpected receipt for ${receipt.suite}`);
    else if (bySuite.has(receipt.suite)) problems.push(`two receipts for ${receipt.suite}`);
    else bySuite.set(receipt.suite, receipt);
  }
  for (const { shard, specs } of jobs) {
    const suite = `ci:${shard}`;
    const receipt = bySuite.get(suite);
    if (!receipt) { problems.push(`no receipt for ${suite}`); continue; }
    const expected = specs.map(spec => spec.file);
    const ran = (receipt.required ?? []).map(spec => spec.file);
    if (JSON.stringify(ran) !== JSON.stringify(expected)) problems.push(`${suite} ran [${ran.join(', ')}], expected [${expected.join(', ')}]`);
    const summary = receipt.testSummary;
    if (receipt.exitCode !== 0 || receipt.signal || receipt.error || !summary || !(summary.tests > 0)
      || summary.fail || summary.cancelled || summary.skipped || summary.todo || summary.pass !== summary.tests) {
      problems.push(`${suite} did not pass: ${receipt.error || JSON.stringify(summary)}`);
    }
  }
  const ran = [...bySuite.values()].flatMap(receipt => (receipt.required ?? []).map(spec => spec.file));
  const twice = [...new Set(ran.filter((file, index) => ran.indexOf(file) !== index))];
  const notRun = selected.map(spec => spec.file).filter(file => !ran.includes(file));
  if (twice.length) problems.push(`run by more than one shard: ${twice.join(', ')}`);
  if (notRun.length) problems.push(`not run by any shard: ${notRun.join(', ')}`);
  if (problems.length) throw new Error(`Browser CI shards did not run the selected specs:\n  ${problems.join('\n  ')}`);
  return { shards: jobs.length, specs: selected.length };
}

export async function browserSuite(root, suite, selected) {
  return selectBrowserSuite(await readdir(new URL('tests/browser/', root)), suite, namedBrowserSpecs(selected));
}

export function requiredTestSummary(tap) {
  const counts = Object.fromEntries(['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'].map(name => {
    const match = tap.match(new RegExp(`^# ${name} (\\d+)$`, 'm'));
    return [name, match ? Number(match[1]) : null];
  }));
  if (!(counts.tests > 0) || Object.values(counts).some(value => value === null)
    || counts.pass + counts.fail + counts.cancelled + counts.skipped + counts.todo !== counts.tests) {
    throw new Error('Browser runner did not report a completed test denominator.');
  }
  if (counts.skipped > 0 || counts.todo > 0 || counts.cancelled > 0) {
    throw new Error(`Required browser coverage did not execute: ${counts.skipped} skipped, ${counts.todo} todo, ${counts.cancelled} cancelled.`);
  }
  return counts;
}
