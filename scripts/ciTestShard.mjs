// Runs one CI shard of `npm test`. CI passes the file list the shell expands for
// `npm test`; every file is assigned to exactly one shard by a deterministic
// greedy split over the weights below, so the shards together run that suite.
//   node scripts/ciTestShard.mjs 2/6 tests/*.test.mjs          run shard 2 of 6
//   node scripts/ciTestShard.mjs --list 2/6 tests/*.test.mjs   print its files
//   node scripts/ciTestShard.mjs --check 6 tests/*.test.mjs    verify 6 shards partition the files
import { spawnSync } from 'node:child_process';
import path from 'node:path';

// Files run at once in a shard: one per vCPU of a CI runner. (`npm test` runs
// six on a developer machine.)
const CONCURRENCY = 4;

// Approximate seconds of the files that take two or more. Every shard ends by
// printing its own (scripts/testFileSeconds.mjs); copy them here when the shards
// drift apart. Unlisted files weigh 1. Weights only balance the shards. A stale
// or missing weight never drops a file.
const WEIGHTS = new Map([
  ['replayCorpusLayoutPart2.test.mjs', 38],
  ['replayInvariants.test.mjs', 38],
  ['replayCorpusLayoutPart3.test.mjs', 37],
  ['replayCorpusLayoutPart4.test.mjs', 34],
  ['replayCorpusLayoutPart1.test.mjs', 33],
  ['spelloutContract.test.mjs', 31],
  ['appBundleSplit.test.mjs', 20],
  ['plaqueHoldPockets.test.mjs', 17],
  ['closingPlaqueRoom.test.mjs', 15],
  ['libraryCopy.test.mjs', 15],
  ['offlineAuditPass.test.mjs', 14],
  ['workspaceContinuity.test.mjs', 14],
  ['visualInvariants.test.mjs', 13],
  ['cameraInvariants.test.mjs', 12],
  ['canopyCameraFit.test.mjs', 11],
  ['movementLayout.test.mjs', 11],
  ['replayCorpusComparator.test.mjs', 11],
  ['stageCamera.test.mjs', 11],
  ['plaqueLayoutJob.test.mjs', 10],
  ['reviewWorkspaceBoundaries.test.mjs', 9],
  ['currentRootLayout.test.mjs', 8],
  ['plaquePlacement.test.mjs', 8],
  ['plaqueReach.test.mjs', 8],
  ['movementReceivingSlots.test.mjs', 7],
  ['publicDisconnect.test.mjs', 7],
  ['relationAnnotationPlacement.test.mjs', 7],
  ['casePlaques.test.mjs', 6],
  ['contractQualificationLiveReview.test.mjs', 6],
  ['tier2ProviderFreeVerification.test.mjs', 6],
  ['workspaceReservation.test.mjs', 6],
  ['cameraCarryClosing.test.mjs', 5],
  ['layoutSnapshot.test.mjs', 5],
  ['plaqueGeometrySchedule.test.mjs', 5],
  ['publicBackgroundParse.test.mjs', 5],
  ['realizationDisplay.test.mjs', 5],
  ['replayMotionContinuity.test.mjs', 5],
  ['parseTicket.test.mjs', 4],
  ['plaqueAvoidsRegions.test.mjs', 4],
  ['replayLandingDependencies.test.mjs', 4],
  ['serverStaleDist.test.mjs', 4],
  ['workspaceConnectedMotion.test.mjs', 4],
  ['nativePlaqueRendering.test.mjs', 3],
  ['providerTransport.test.mjs', 3],
  ['relationOrderConstruction.test.mjs', 3],
  ['replayAtomicHeadOwnership.test.mjs', 3],
  ['replayNamedAtlasRegressions.test.mjs', 3],
  ['researchGeneration.test.mjs', 3],
  ['workspaceComponentLifetime.test.mjs', 3],
  ['anchorRails.test.mjs', 2],
  ['buildReplayReview.test.mjs', 2],
  ['codexQualification.test.mjs', 2],
  ['contractQualificationReview.test.mjs', 2],
  ['fallbackWordBrackets.test.mjs', 2],
  ['headMovementLanding.test.mjs', 2],
  ['heldoutClaims.test.mjs', 2],
  ['libraryLibrarian.test.mjs', 2],
  ['libraryScene.test.mjs', 2],
  ['movementEndpoints.test.mjs', 2],
  ['movementHostContinuity.test.mjs', 2],
  ['publicRequestPin.test.mjs', 2],
  ['realizationReplay.test.mjs', 2],
  ['relationQualifiedAssignments.test.mjs', 2],
  ['replayPreparation.test.mjs', 2],
  ['replayRetainedParents.test.mjs', 2],
  ['replayScreenshotRegressions.test.mjs', 2],
  ['replayStepInvariants.test.mjs', 2],
  ['replayWorkspace.test.mjs', 2],
  ['treeLabelMeasure.test.mjs', 2],
  ['treeNotation.test.mjs', 2],
  ['treeViewport.test.mjs', 2],
]);

const weight = file => WEIGHTS.get(path.basename(file)) ?? 1;

// Node runs a shard's files in sorted order, so its heaviest file may start
// last; a shard's cost is therefore its other files spread over the
// concurrency, plus that heaviest file.
function assign(files, total) {
  const shards = Array.from({ length: total }, () => ({ files: [], sum: 0, max: 0 }));
  const cost = (sum, max) => (sum - max) / CONCURRENCY + max;
  const ordered = [...new Set(files)].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : a > b ? 1 : 0));
  for (const file of ordered) {
    const w = weight(file);
    let best = shards[0];
    for (const shard of shards) {
      if (cost(shard.sum + w, Math.max(shard.max, w)) < cost(best.sum + w, Math.max(best.max, w))) best = shard;
    }
    best.files.push(file);
    best.sum += w;
    best.max = Math.max(best.max, w);
  }
  return shards.map(shard => shard.files.sort());
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const args = process.argv.slice(2);
const mode = args[0] === '--list' || args[0] === '--check' ? args.shift() : 'run';
const [spec, ...files] = args;
if (!files.length) fail('Usage: node scripts/ciTestShard.mjs [--list] INDEX/TOTAL FILE... | --check TOTAL FILE...');

if (mode === '--check') {
  const total = Number(spec);
  if (!Number.isInteger(total) || total < 1) fail(`Invalid shard total ${spec}`);
  const shards = assign(files, total);
  const assigned = shards.flat();
  const expected = [...new Set(files)].sort();
  if (shards.some(shard => !shard.length)) fail('A shard has no files.');
  if (assigned.length !== expected.length || [...assigned].sort().some((file, index) => file !== expected[index])) {
    fail('The shards do not partition the test files.');
  }
  shards.forEach((shard, index) => console.log(`shard ${index + 1}/${total}: ${shard.length} files, weight ${shard.reduce((sum, file) => sum + weight(file), 0)}`));
  console.log(`${expected.length} files, each in exactly one of ${total} shards.`);
  process.exit(0);
}

const match = /^(\d+)\/(\d+)$/.exec(spec ?? '');
const index = Number(match?.[1]), total = Number(match?.[2]);
if (!match || index < 1 || index > total) fail(`Invalid shard ${spec}; expected INDEX/TOTAL`);
const shard = assign(files, total)[index - 1];
// `node --test` with no files would run its default pattern instead.
if (!shard.length) fail(`Shard ${spec} has no files.`);
if (mode === '--list') {
  console.log(shard.join('\n'));
  process.exit(0);
}
const result = spawnSync(process.execPath, ['--test', `--test-concurrency=${CONCURRENCY}`,
  '--test-reporter=spec', '--test-reporter-destination=stdout',
  `--test-reporter=${new URL('./testFileSeconds.mjs', import.meta.url).href}`, '--test-reporter-destination=stdout', ...shard], { stdio: 'inherit' });
if (result.error) fail(String(result.error));
process.exit(result.status ?? 1);
