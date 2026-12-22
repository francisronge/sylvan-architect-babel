// Runs one CI shard of `npm test`. CI passes the file list the shell expands for
// `npm test`; every file is assigned to exactly one shard by a deterministic
// greedy split over the weights below, so the shards together run that suite.
//   node scripts/ciTestShard.mjs 2/8 tests/*.test.mjs          run shard 2 of 8
//   node scripts/ciTestShard.mjs --list 2/8 tests/*.test.mjs   print its files
//   node scripts/ciTestShard.mjs --check 8 tests/*.test.mjs    verify 8 shards partition the files
import { spawnSync } from 'node:child_process';
import path from 'node:path';

// Files run at once in a shard. `npm test` runs six on a developer machine; a CI
// runner's four vCPUs do about 2.5 cores of work, so a fourth file only slows
// the other three.
const CONCURRENCY = 3;

// Approximate seconds of the files that take two or more. Every shard ends by
// printing its own (scripts/testFileSeconds.mjs); copy them here when the shards
// drift apart. Unlisted files weigh 1. Weights only balance the shards. A stale
// or missing weight never drops a file.
const WEIGHTS = new Map([
  ['replayCorpusLayoutPart3.test.mjs', 80],
  ['replayCorpusLayoutPart1.test.mjs', 75],
  ['replayCorpusLayoutPart2.test.mjs', 72],
  ['replayCorpusLayoutPart4.test.mjs', 71],
  ['plaqueHoldPockets.test.mjs', 61],
  ['replayInvariants.test.mjs', 57],
  ['offlineAuditPass.test.mjs', 56],
  ['closingPlaqueRoom.test.mjs', 55],
  ['appBundleSplit.test.mjs', 54],
  ['spelloutContract.test.mjs', 53],
  ['libraryCopy.test.mjs', 48],
  ['cameraInvariants.test.mjs', 38],
  ['plaqueLayoutJob.test.mjs', 38],
  ['movementLayout.test.mjs', 33],
  ['replayCorpusComparator.test.mjs', 32],
  ['workspaceContinuity.test.mjs', 32],
  ['canopyCameraFit.test.mjs', 28],
  ['contractQualificationLiveReview.test.mjs', 27],
  ['reviewWorkspaceBoundaries.test.mjs', 27],
  ['visualInvariants.test.mjs', 27],
  ['currentRootLayout.test.mjs', 26],
  ['relationAnnotationPlacement.test.mjs', 25],
  ['plaqueReach.test.mjs', 24],
  ['plaquePlacement.test.mjs', 23],
  ['stageCamera.test.mjs', 22],
  ['cameraCarryClosing.test.mjs', 21],
  ['movementReceivingSlots.test.mjs', 21],
  ['tier2ProviderFreeVerification.test.mjs', 19],
  ['layoutSnapshot.test.mjs', 18],
  ['realizationDisplay.test.mjs', 18],
  ['plaqueGeometrySchedule.test.mjs', 17],
  ['casePlaques.test.mjs', 14],
  ['replayMotionContinuity.test.mjs', 12],
  ['buildReplayReview.test.mjs', 11],
  ['workspaceReservation.test.mjs', 11],
  ['headMovementLanding.test.mjs', 10],
  ['libraryScene.test.mjs', 10],
  ['plaqueAvoidsRegions.test.mjs', 10],
  ['relationOrderConstruction.test.mjs', 10],
  ['anchorRails.test.mjs', 9],
  ['nativePlaqueRendering.test.mjs', 9],
  ['replayNamedAtlasRegressions.test.mjs', 9],
  ['replayPreparation.test.mjs', 9],
  ['workspaceConnectedMotion.test.mjs', 9],
  ['contractQualificationReview.test.mjs', 8],
  ['heldoutClaims.test.mjs', 8],
  ['publicDisconnect.test.mjs', 8],
  ['replayLandingDependencies.test.mjs', 8],
  ['replayScreenshotRegressions.test.mjs', 8],
  ['movementHostContinuity.test.mjs', 7],
  ['realizationReplay.test.mjs', 7],
  ['replayAtomicHeadOwnership.test.mjs', 7],
  ['researchGeneration.test.mjs', 7],
  ['treeViewport.test.mjs', 7],
  ['workspaceComponentLifetime.test.mjs', 7],
  ['failedOutputInspection.test.mjs', 6],
  ['fallbackWordBrackets.test.mjs', 6],
  ['movementEndpoints.test.mjs', 6],
  ['publicBackgroundParse.test.mjs', 6],
  ['replayRetainedParents.test.mjs', 6],
  ['serverStaleDist.test.mjs', 6],
  ['libraryLibrarian.test.mjs', 5],
  ['parseTicket.test.mjs', 5],
  ['replayStepInvariants.test.mjs', 5],
  ['replayUnrecognizedMovement.test.mjs', 5],
  ['replayWorkspace.test.mjs', 5],
  ['treeNotation.test.mjs', 5],
  ['bindingDomains.test.mjs', 4],
  ['movementClauseRoles.test.mjs', 4],
  ['movementDiagnosticOwnership.test.mjs', 4],
  ['movementLandingEvidence.test.mjs', 4],
  ['publicRequestPin.test.mjs', 4],
  ['relationQualifiedAssignments.test.mjs', 4],
  ['replayDisplayIdentity.test.mjs', 4],
  ['sharedMovement.test.mjs', 4],
  ['structuralMovement.test.mjs', 4],
  ['treeLabelMeasure.test.mjs', 4],
  ['workspaceAttachmentContinuity.test.mjs', 4],
  ['workspaceHosts.test.mjs', 4],
  ['agreementPaths.test.mjs', 3],
  ['assignmentContinuity.test.mjs', 3],
  ['bareLabelParity.test.mjs', 3],
  ['browserVisualAudit.test.mjs', 3],
  ['compoundAssignments.test.mjs', 3],
  ['movementContext.test.mjs', 3],
  ['nativePlaqueLayout.test.mjs', 3],
  ['orchardAppParity.test.mjs', 3],
  ['parseAdapterParity.test.mjs', 3],
  ['privateArtifactModes.test.mjs', 3],
  ['providerTransport.test.mjs', 3],
  ['publicApp.test.mjs', 3],
  ['recoveredMovement.test.mjs', 3],
  ['relationDrawingRecovery.test.mjs', 3],
  ['replayTiming.test.mjs', 3],
  ['reviewRuntimeBuildRoot.test.mjs', 3],
  ['specializedTrajectoryOwnership.test.mjs', 3],
  ['tier2Paint.test.mjs', 3],
  ['changedRelationReplay.test.mjs', 2],
  ['codexQualification.test.mjs', 2],
  ['corpusArchiveManifest.test.mjs', 2],
  ['expressParseAdmission.test.mjs', 2],
  ['indexLetters.test.mjs', 2],
  ['manualCodexApp.test.mjs', 2],
  ['movementFirstCopyIdentity.test.mjs', 2],
  ['nativeRelationContent.test.mjs', 2],
  ['partsListContract.test.mjs', 2],
  ['quantifierRaising.test.mjs', 2],
  ['replayConstructionDependencies.test.mjs', 2],
  ['sidewardMovement.test.mjs', 2],
  ['workspaceClearance.test.mjs', 2],
]);

const weight = file => WEIGHTS.get(path.basename(file)) ?? 1;

// The runner is busy throughout a shard, so its files' seconds added up decide
// how long it takes. The heaviest file goes first, each to the lightest shard.
function assign(files, total) {
  const shards = Array.from({ length: total }, () => ({ files: [], sum: 0 }));
  const ordered = [...new Set(files)].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : a > b ? 1 : 0));
  for (const file of ordered) {
    const lightest = shards.reduce((best, shard) => shard.sum < best.sum ? shard : best);
    lightest.files.push(file);
    lightest.sum += weight(file);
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
