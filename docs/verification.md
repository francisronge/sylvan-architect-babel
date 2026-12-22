# Verification

How Babel's checks work, what each one proves and how to run it. `AGENTS.md`
says which check a change needs; this document is the reference behind it.

## Local changes

Select a case by the behavior you changed. For example, the parse selector's
hover check runs in Chromium and WebKit with this command.

```sh
node --test --test-name-pattern='bough lights' tests/browser/publicLaunch.test.mjs
```

Look for the case name under both engines. Node can print a passing file name
when no case ran. For new browser groups, register cases synchronously with
`describe` and `test` so each can be selected by name. Keep expensive setup
in hooks or inside the selected cases. Stop once the affected behavior is
verified. The complete suites below are for CI, merge, release and explicit
full-suite requests.

The light on the Library's large faces is traced once in Blender and kept in
`public/library/bounce.webp`. After a change to the carpentry, the lamps or the
colour of a large surface, run `node scripts/bakeLibraryLight.mjs` (about a
minute). After that, or any other change to the light, carpentry or bindings,
run `node scripts/exposeArrival.mjs` on a machine with a graphics processor. It
redraws the still shown while the room loads, which must match the live room.

## Setup

Use Node 24 and `npm ci`. Install the locked browser runtimes with
`npx --no-install playwright install chromium webkit`; Linux CI also installs
their system dependencies. `npm run verify:doctor` checks Node, installed
dependencies, browser executables, suite ownership and corpus inputs. It checks
prerequisites, not rendered correctness, and starts no server or provider request.

## Checks

| Command | What it proves |
|---|---|
| `npm run verify:all` | Typechecking, exception growth and every provider-free test, including the parse contract (which reuses the parser's rules; a malformed individual relation stays an explicit warning, not proof of a correct relation) and the Replay invariant sweep over every committed fixture analysis (`tests/replayInvariants.test.mjs`), whose `movement-shown-as-movement` rule fails when an authored chain or recognized movement gets its landing from construction or another relation's moment instead of its own claim's moment. The same sweep checks index letters: each label shows a letter once (`one-letter-per-label`), every letter belongs to a dependency containing its node: a movement chain, an identity coindex, a theta grid, or the authored label or word (`label-index-owned`), a shared restated plaque keeps each claim's letters (`restated-letters-kept`), a gap label shows only the model's own text, its gap's word or category label or a value it authored, and never notation Babel writes (`no-generated-gap-label`), and no two plaques of one frame (node plaques and Case-assignment paths) share the identity plaque allocation keys on (`plan-identity-unique`). A lexical item's word never appears without its category label, and a category is never selected without the word it spells (`word-with-category`). `node scripts/auditReplayInvariants.mjs --out /tmp/invariants.json` runs the same invariants over fixtures and saved qualification batches. |
| `npm run verify:exceptions` | Part of `verify:all` and CI. Fails when a change adds an entry to `tests/helpers/*Exceptions.mjs`, lists a fault at more places or raises a bound without Francis's approval on that entry (`approval: { by, on, note, accepts }`, `accepts` being the entry's `at` as he accepted it), or when an entry grows beyond what its approval accepts. Approvals do not expire; renumbered frames are not growth, and unrelated later commits do not invalidate an approval. An existing approval is never edited or removed: while its entry stays within what it accepts, its by, on and note stay exactly as written (its accepts may narrow with the entry); only a new approval for a value it does not accept may replace it, never dated earlier. |
| `npm run verify:replay-offline` | Runs `verify:visual-offline` and `verify:camera-offline` in one pass, with the layout fingerprint, preparing each analysis once. CI runs it. |
| `npm run verify:visual-offline` | Lays out every committed fixture frame and Canopy offline at 1440×900 and 2560×1440 and checks overlapping text, lines through plaques or text, distant plaques and role labels, broken label wraps, clipping, branches off the one-row grid, sisters on different rows, parents more than a pixel off the midpoint of their outermost visible daughters, plaques that jump while their anchor holds and nothing new takes the pocket they leave, and one node showing two plaques with the same face (rows or a theta grid) for different claims (`duplicate-plaque`; a Case or agreement path's faceless plaque is not checked). Fails on findings not in `tests/helpers/visualExceptions.mjs`, beyond their bound, or stale. Also checks the layout fingerprint (below). |
| `npm run verify:camera-offline` | Runs the real camera fit on the same frames at 1440×900 and 390×844 through every adjacent step, a reversal after each arrival and direct selection. Checks settled path independence (justified forward retention only), content placement, first-paint continuity, within-stage stability, that the Canopy paints the last Replay frame's syntax unchanged (`canopy-final-frame`) and shows the whole tree centred (`canopy-placement`). Exceptions: `tests/helpers/cameraExceptions.mjs`. It does not see browser timing or painted motion between poses. |
| `npm run verify:corpus -- --baseline-root /base --candidate-root /candidate --output /tmp/comparison.json` | Compares the same records in two checkouts on the measured layout the browser paints. Fails when a movement the baseline shows as movement loses its moment or trajectory, or on a noticeable new or farther motion fault (see Motion rule). CI runs it over every committed fixture against the PR base. `--jobs N` (default up to four) sets the worker processes both checkouts share; it changes only the wall time. |
| `npm run verify:renderer-browser` | Relation drawing in Chromium: native endpoint attachment, persistence, zoom/Fit and narrow views. |
| `npm run verify:browser` | Every required browser spec, including real app failure recovery and Tree Bank save/reopen. Missing, unowned or skipped required specs fail. |
| `npm run verify:browser-webkit` | The bounded Chromium/WebKit renderer and comparison-visibility matrix. Not a substitute for reviewing UI changes in the macOS in-app browser. |
| `npm run verify:browser-visual` | Renders the human-catalogue analyses with the production renderer in Chromium at 1440×900 and 390×844 and judges every painted frame and the Canopy with the shared geometry rules, index letters, settled poses against the camera policy, and every animation frame of each Next step, rapid Next run and resize (empty or faded frames, off-canvas, jumping or blinking syntax and marks, jitter). Fails on findings not in `tests/helpers/browserVisualExceptions.mjs`, beyond their bound or stale, and on unjudged places. A rapid run that shows no fault is repeated once and a fault either run shows counts, so browser timing cannot make a listed fault look gone. A flagged Next step is re-run along the same route of Next presses, since the camera a step starts from depends on the steps before it. A node's own path (in tree coordinates) and the camera's are judged apart for fly-ins, so one move followed by the stage's zoom is not read as flying out and back. macOS only (see CI). |
| `npm run verify:renderer-performance -- --baseline-root /base --report /tmp/timing.json` | First-paint budget against a base checkout; both need locked dependencies. A set too noisy to judge (`unstable`) is measured once more and that fresh set is judged; a regression is final. Full preparation is reported but has no budget yet. |
| `npm run release:check` | Runs `verify:all` and `verify:replay-offline`, then builds the internal app and public Babel in turn, checking assets and notices after each build. Finishes with `verify:browser` and `verify:browser-visual`. Stops at the first failure. Run renderer performance separately. |

### Layout fingerprint

`fixtures/replay-snapshots/fixture-layout.json` fingerprints, per committed
fixture analysis, every desktop Replay frame (laid-out text, branches, plaques,
role labels, connectors, every other bound relation mark, and the camera Fit, to
0.01 tree units), its Replay panel text, the Canopy and each relation's tier
(`tests/helpers/layoutSnapshot.mjs`). A refactor must leave it unchanged.
`node scripts/explainLayoutChange.mjs --baseline-root /path/to/base` shows what
moved in each changed frame. A behavior change rewrites it with
`--update-snapshot`; review the diff, never regenerate blind. Mobile and painted
motion between frames are not fingerprinted.

### Tolerance

On 27 Oct 2026 Francis asked for gates that stop raising differences he would not
notice. The checks therefore treat a measure within 5% above its listed bound as
within it, and a bound growing by at most 5% as no growth (`BOUND_TOLERANCE`,
`tests/helpers/findings.mjs`). A fault at more places always counts. Tolerated
changes remain in the raw audit for regression accounting, while accepted
baseline observations are reported separately from open faults. Look at any
new or beyond-bound result in the real renderer and decide whether he would
notice.

### Motion rule

`scripts/replayMotionContinuity.mjs` decides ownership from each frame's own
step, not from either checkout's planner diagnostics. It reports syntax that
moves at a step that does not own it, and material that moves at the step
attaching it. A movement step owns the closing of the gap its phrase leaves
(`closingGroups`). Within a stage it measures layout motion; across a stage boundary
it first removes the camera carry (`carryCamera`), as the screen does. Where the
stage plan's own closing moves syntax across that boundary, the plan records it
and the carry keeps the block that holds still instead of a tied midpoint
(`carriedMedian`); everywhere else the carry is the plain median. Where the
movement opening a stage closes the room it leaves, the plan also records the
shared syntax that closing does not move (`stageCoordinates.entryCarry`), and
the carry holds that syntax still while the closing side slides; the screen
gives that up only where it would paint shared syntax farther beyond the view.
A tie between two equal blocks of a narrowed reference (lowered or held) follows
the block the rest of the unmoved syntax agrees with.
Rows come from one plan for the whole Replay (`planReplayRows`): at a step
that inserts a parent above syntax it already painted, the larger side keeps
its row and the smaller moves, so the rule lets the syntax above that new
parent rise straight up by one row per level the step inserts in its tree
(`insertionRises`). Where a boundary inserts a parent above an existing subtree,
the carry holds the syntax it does not lower (`carryReference`), unless the
lowered syntax is the larger side, which then holds. When three nodes or fewer are left,
it holds them only if the lowered words keep their place beside them, which the
stage plan arranges where earlier stages have room (`holdLoweredSubtrees`);
otherwise the lowered syntax decides the carry.

A new fault of at least 20 tree units (`NOTICEABLE_MOTION`), or an existing one
moving farther by at least the larger of 20 units and 10% of its old distance
(`NOTICEABLE_MOTION_GROWTH`), fails the comparison unless an approved entry of
`tests/helpers/motionExceptions.mjs` (`record`, `rule: 'motion'`, `subtype`,
`subject`, `at: { '-': { frame: distance } }`) covers it. Smaller faults are
listed as `tolerated`, covered ones as `excepted`. Motion and continuity faults
are matched between checkouts by their step (`replayStepKeys`), and completed
widths by their stage, never by frame number, so a change in how many steps
build a stage neither invents nor hides a fault.

With `--fixtures`, a fixture the layout fingerprint covers is judged by motion,
continuity, geometry and movement only; its Replay, plan, layout and width
changes are reviewed through the fingerprint (`allowFingerprintedFixtures`). A
fixture the change adds is judged by motion, continuity and geometry only
(`allowAddedFixtures`). The run decides both from the two checkouts each time;
no manifest can claim them.

A record of a manifest is judged strictly unless its `allow` entry covers this
exact change. An intended Replay, plan, final-layout or width change needs
`"allow": {"replay": true, …, "reason": "…", "from": "…", "to": "…"}`, where
`from` and `to` are `fingerprints.baseline` and `fingerprints.candidate` of that
record in the verify:corpus report: fingerprints of everything an allowance can
waive (the Replay, the relation plan and every frame's points and widths) in
the base and in this change. The entry waives only the comparisons it names, and
only while both fingerprints match; a further change on the branch needs new
fingerprints. Otherwise it waives nothing and fails as `stale-allow`. Once the
change merges, the base measures `to`: while the record stays unchanged the
summary lists the entry under `removableAllows` without failing, so an unrelated
change is not blocked; remove it then (removing an entry only tightens the
check). Any change to that record fails as `stale-allow` until it is removed. The fingerprints
are the same on macOS and on CI's Linux runners for the same sources (31 Oct
2026, 140 records). The manifest links
representative fixtures for movement and ordinary wrappers, later movement,
separately established pronunciation, multiple roots, nonmovement construction,
Tier 2 persistence and malformed claims. `--archive-manifest /private/index.json`
adds private saved records; unknown mechanism coverage is reported.

For a wider comparison, `node scripts/buildCorpusArchiveManifest.mjs --fixtures
--runs /path/batch/runs --out /tmp/archive.json` names every committed fixture
analysis with a saved sentence and every analysis of saved qualification runs;
pass it as `--archive-manifest`, with a larger `--timeout-ms` for a large archive.
Fixture analyses without a saved sentence are listed as skipped. Every changed
record still needs its own review.

## What each check can and cannot see

- The offline visual audit runs the production layout, plaque allocation, camera
  Fit and neutral-label placement with text measured from the bundled fonts. Its
  findings are leads for a native capture, not proof of a pixel. It does not see
  positions only screen refinements set, index letters, or motion between frames.
  Its rules (`tests/helpers/visualRules.mjs`) judge normalized frames, so a
  browser probe can reuse them; findings and exceptions follow
  `tests/helpers/findings.mjs`.
- The corpus comparator checks Replay, plans and the tree layout the renderer
  paints. It does not see native text rendering, plaque painting, connectors or
  the camera.
- `tests/uiContrast.test.mjs` (in `verify:all`) measures every interface text
  and control color listed in `tests/helpers/uiContrastPairs.mjs` against WCAG
  2.2 AA, composited over its background at the lightest point of the page
  gradient, and fails when a listed class leaves its file. It does not see
  colors missing from that list, the tree renderer's marks, or the painted page.
- A new guard must fail on the historical defect or a controlled bad result
  before a passing candidate is accepted; passing counts alone prove nothing.

## Discovery over saved runs

- Visual audit: `node scripts/auditReplayVisuals.mjs --fixtures --batches /path/codex-qualification --out /tmp/visual-audit.json` (mobile included).
- Camera audit: the same `auditReplayVisuals.mjs` with `--audit camera --batches /path/codex-qualification --viewports desktop,wide-short,mobile` (each `--audit` takes its own `--viewports`).
- Browser audit of a review page: `node scripts/auditReplayBrowser.mjs --page PAGE.html --cases all --out /tmp/audit` (`--dry-run`, `--shard`, `--baseline`).

## CI

CI and browser verification run on every pull request and nightly on main, not
after a merge: a pull request must be up to date with main, so it has already
verified the merged tree. The required checks are the aggregating
`Provider-free verification` job and `Renderer performance`.

A pull request runs only the checks its files can affect
(`scripts/ciChangeScope.mjs`, `tests/ciChangeScope.test.mjs`):

- Only Markdown that no check reads, with nothing deleted or renamed: every
  heavy job is skipped and the required checks pass at once. Markdown a test
  or script names (README.md's browser list, the Tier 2 dispatch spec's audit
  table, the documents whose links the release check follows) runs the
  checks, and so does a deleted or renamed Markdown file, which can break a
  link.
- Nothing the Replay checks read: typecheck, offline tests, the build and
  any browser specs it reaches run; static Replay geometry and camera, Replay motion and
  renderer performance are skipped. Those checks build their own page around
  the renderer and never load `App.tsx`, so a change to the app's screens
  cannot reach them. "What they read" is the import graph of their entry
  scripts, the files their package.json commands name (the exception lists,
  the layout fingerprint), plus `fixtures/`, `public/`, dependency locks,
  build configuration and the workflows. A test helper counts only when a
  Replay check imports or names it: `tests/helpers/uiContrastPairs.mjs` is
  read by an offline test alone and runs none of them. Type-only imports are
  not followed, since TypeScript erases them: `types.ts` and `replay/types.ts`
  hold no code, so a change there runs typecheck and the offline tests only.
- Anything else runs every job but the browser specs it cannot reach (below).
  Nightly and manual runs run everything.

Browser specs are chosen per file, by the same script. A spec runs when the
change touches something it can reach: the modules it imports, the app page it
opens, and the files, fixtures and scripts it names. `BROWSER_SPECS` in
`scripts/browserSuites.mjs` declares two things imports cannot say:

- `page`: which page the spec opens. A Library spec walks in through public
  Babel but judges the Library, so a change to the sentence screen does not run
  it; the specs that open `public` or `internal` still walk through that door.
- `tree: false`: a spec about the Library's rooms and paper, which judges
  nothing that `TreeVisualizer.tsx` or the Replay compiler decides.

So a change to `server/` alone starts no browser on a Mac, and a renderer change
skips the Library's rooms. Every spec runs for a change to dependencies, build
configuration, `.github/`, the scripts that choose and run the specs, a helper
that two or more specs share, a file the script does not recognise, and nightly
and manual runs. In a stack the change is the pull request's own diff against
its base. What a pull request skips, the nightly run on main covers.
`node scripts/ciChangeScope.mjs --base <base>` names the specs a branch runs.

Every checkout leaves out `docs/research/assets` (research screenshots, about
140 MB, most of the repository), which no check reads; before, downloading it
took most of each job's first minute and a half.

CI splits the heavy gates across runners without changing what they judge.
`verify:replay-offline` and `verify:corpus` each run as three shards
(`--shard I/3`, writing raw results with `--results-out` or `--snapshots-out`)
and a job that judges them together (`--merge FILE`, once per shard). The merge
selects the same analyses and options itself, refuses unless the shards hold
each analysis exactly once, and then reports, fails and checks exceptions and
fingerprints as one run does. A merge loads no npm package, so the merge jobs
skip `npm ci`; the merge tests run with packages refused
(`tests/helpers/refusePackages.mjs`). Runner images cache different Node.js 24
releases and the corpus merge refuses shards measured on another one, so the
`scope` job resolves one release per run and every shard and merge job
installs exactly that release (`tests/ciChangeScope.test.mjs`, which also
keeps each shard matrix, job name and merge at one shard count). Offline tests run as eight shards balanced by the
measured file weights in `scripts/ciTestShard.mjs`; each shard ends by listing
the seconds its files took, which is where the weights come from. The selected browser specs
run as up to three Linux and three macOS shards, fewer when they are short,
balanced by `ciSeconds` in `scripts/browserSuites.mjs`. Both fail unless every
file (for browsers, every selected one) runs exactly once. The Library's specs
take the macOS shards: Linux runners have no graphics chip, and without one the
first room takes about five times longer to draw. A shard serves each app once
for all its specs and runs one spec file at a time. GitHub's runners differ in CPU (an
older AMD EPYC 7763 audits the same shard about 1.5 times slower than a 9V45),
so wall times vary between runs.

`verify:browser-visual` is not a CI job: Linux Chromium paints slightly
differently from macOS, where its bounds were measured. Before merging a pull
request that touches what the Replay checks read, run it on macOS against the
pull request's head. `node scripts/ciChangeScope.mjs --base origin/main` says
whether a branch does; when it says no, skip the local Replay gates too
(`verify:replay-offline`, `verify:corpus`, `verify:browser-visual`, renderer
performance).

## Evidence

Browser receipts, TAP output and failure captures go outside the worktree; use
`-- --evidence /tmp/babel-browser-check` to name the directory. Failure
screenshots are always kept. Videos are off by default because no check reads
them; add `-- --video` (or `BABEL_BROWSER_VIDEO=1`) to record the app workflow,
closeout and feature-composition sessions when reviewing motion.

For archived Replay captures, run `node scripts/captureReplayArtifact.mjs --bundle
/path/input.json --out /tmp/capture --app-url http://127.0.0.1:5177` against an
already running loopback app. Captures wait for the requested painted frame and
settled camera, keep raw payloads, fingerprint loaded runtime assets and fail on
browser errors. `node scripts/buildReplayContactSheets.mjs --render-dir
/tmp/capture --out /tmp/sheets` waits for every image to decode. Both need empty
output directories; `--browser /path/to/executable` records the browser used.

Saved production review runtimes carry a complete input manifest (CSS content
membership, dependency lock, build tools, virtual entry source); rebuild older
incomplete ones. Bundle imports are recorded separately from CSS-only inputs. A
reused virtual-entry atlas needs `BABEL_TIER2_ATLAS_ENTRY_FILE` pointing to its
exact expected entry.
