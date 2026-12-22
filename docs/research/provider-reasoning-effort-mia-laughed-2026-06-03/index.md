---
title: Low Reasoning Effort On A Tiny Babel Derivation
description: Mini research devlog comparing Gemini 3.1 Pro, GPT-5.5, and Claude Opus 4.8 at low reasoning effort on Mia laughed.
archived: true
---

> **Archived Codex-generated research note.** Codex generated this page during an earlier phase of Babel. It preserves old project history and helps show how Babel progressed and evolved over time, but it does not represent Babel today or my current work and standards as its developer. [Browse the research archive](/sylvan-architect-babel/research/archive/).

<div class="paper-hero">
  <p class="paper-kicker">Mini Research Devlog</p>
  <h1 class="paper-title">Low Reasoning Effort On A Tiny Babel Derivation</h1>
  <p class="paper-subtitle">A one-sentence scout run for reasoning-effort settings in Babel.</p>
  <div class="paper-meta-grid">
    <div class="paper-meta-item">
      <span class="paper-meta-label">Date</span>
      <p>June 3, 2026</p>
    </div>
    <div class="paper-meta-item">
      <span class="paper-meta-label">Sentence</span>
      <p><code>Mia laughed.</code></p>
    </div>
    <div class="paper-meta-item">
      <span class="paper-meta-label">Framework</span>
      <p>Minimalist Program</p>
    </div>
    <div class="paper-meta-item">
      <span class="paper-meta-label">Effort</span>
      <p>Low, one provider call per route</p>
    </div>
    <div class="paper-meta-item">
      <span class="paper-meta-label">Main Site</span>
      <a href="https://francisronge.github.io/sylvan-architect-babel/">Back to Sylvan Babel</a>
    </div>
    <div class="paper-meta-item">
      <span class="paper-meta-label">Asset Source</span>
      <a href="https://github.com/francisronge/sylvan-architect-babel/tree/main/docs/research/assets/provider-reasoning-effort-mia-laughed-2026-06-03">GitHub asset folder</a>
    </div>
  </div>
</div>

## Abstract

This run tested a deliberately tiny sentence at low reasoning effort across the three frontier routes currently under comparison in Babel: Gemini 3.1 Pro, GPT-5.5, and Claude Opus 4.8. Each provider received one parse request. There were no retries and no provider fallbacks.

After the compact-stage prompt fix, all three routes produced usable derivations for `Mia laughed.` This is a narrow result: low effort can handle a very small intransitive clause. It tells us nothing yet about sentences with embedding, wh-movement, passive structure, head movement, or multiple copy chains.

The run also exposed two brittle renderer assumptions through GPT's output: relation indexes broke when an unrendered Agree relation preceded movement, and a stage containing both lower and higher occurrences displayed the movement target too early. I fixed both without changing the provider output. GPT's projection-label mismatch remains visible as model evidence.

## Method

The sentence was intentionally simple. I was testing whether low reasoning effort could still return a forward, sentence-specific Babel derivation under the current contract, not whether the models could handle difficult syntax.

Rules for this run:

- one API call per provider route;
- no retries;
- no fallbacks;
- saved raw provider text, parsed payload, normalized bundle, render, replay GIF, token usage, timing, and estimated cost;
- renderer fixes were applied only to display/compile the saved model output, not to create a new model analysis.

Pricing estimates use saved provider usage fields and public provider pricing checked on June 3, 2026. For Gemini, billed output includes visible output plus thinking tokens. For GPT and Claude, the saved output token count is used directly. These are estimates, not invoices.

Pricing references: [OpenAI API pricing](https://openai.com/api/pricing/), [Claude pricing](https://claude.com/pricing), and [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing).

| Route | Model | Effort | Stored elapsed time | Input tokens | Visible output tokens | Thinking tokens | Estimated API cost | Render frames |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Gemini | Gemini 3.1 Pro Preview | Low | 23.3s | 3,762 | 1,017 | 1,945 | $0.0431 | 20 |
| Claude | Claude Opus 4.8 | Low | 15.6s | 5,990 | 1,051 | 0 | $0.0562 | 13 |
| GPT | GPT-5.5 | Low | 33.3s | 3,701 | 1,705 | 0 | $0.0697 | 12 |

The Claude estimate uses the Opus-class `$5 / 1M input` and `$25 / 1M output` rate recorded in the artifact summary. The public pricing page currently lists that rate for the Opus family; the saved artifact model id is `claude-opus-4-8`.

## Result

Low effort did not collapse on this tiny sentence. The three providers returned compact derivations with enough structure for Babel to normalize, replay, and render:

- Gemini returned 3 derivation stages.
- Claude returned 4 derivation stages.
- GPT returned 2 derivation stages.

For this sentence, GPT's 2-stage result is acceptable. The first stage builds the verbal predicate with the subject in the verbal domain. The second stage adds finite T and records the subject movement relation. A numerical stage floor would be wrong here; it previously caused the model to pad or repeat structure.

Stage count is not the constraint. Each stage needs to make a real, sentence-specific derivational claim witnessed by `workspaceForest`.

## Linguistic Baseline

`Mia laughed.` is a small sentence, but it still has a real syntactic profile. In a Minimalist analysis, `laugh` is most naturally treated as an unergative predicate: the sole argument is an external argument of the verbal event, not an internal object that starts inside the complement position. A good derivation should therefore build a verbal domain, introduce `Mia` as the argument associated with that event, and then let the finite clause place the pronounced subject in the surface subject position.

Finite T should provide the clausal finite position, with tense, phi/Agree, case, and EPP content if the analysis uses those commitments. The past-tense morphology can be recorded as a T feature realized on the verb `laughed`; the model does not need to invent a second overt tense token. Subject raising to Spec-TP is a standard choice: the lower occurrence remains the thematic occurrence, and the higher occurrence is the pronounced subject.

A null declarative C is optional at this scale. It is linguistically fine when the provider explicitly uses C to type the clause. It is also fine for a compact derivation to stop at TP if the final workspace is otherwise converged and spells the sentence. This sentence does not test harder machinery: no embedding, no wh-dependency, no object movement, no passive, no auxiliary sequence, and no long copy chain.

## Gemini 3.1 Pro Low

Gemini produced the most compact successful derivation. It built the verbal domain, then introduced a null subject-landing shell, finite T, and subject movement, then added the null declarative C. The movement relation is explicit and rendered as a phrasal trajectory from the lower DP position to the higher DP position.

| Replay | Canopy | Notes |
| --- | --- | --- |
| ![Gemini low reasoning replay](../assets/provider-reasoning-effort-mia-laughed-2026-06-03/gemini-low-replay.gif) | ![Gemini low reasoning canopy](../assets/provider-reasoning-effort-mia-laughed-2026-06-03/gemini-low-canopy.png) | ![Gemini low reasoning notes](../assets/provider-reasoning-effort-mia-laughed-2026-06-03/gemini-low-notes.png) |

### Linguistic Audit

Gemini gives the most textbook Minimalist shape for this sentence. It treats `laughed` as an intransitive verbal predicate, introduces `Mia` as the external argument in the verbal domain, then adds finite T with EPP, phi-agreement, nominative case, and subject raising. This is a standard unergative analysis.

The DP analysis is clean: `Mia` is pronounced under D inside a DP shell, and the moved/lower subject occurrences share lineage. The lower copy is silent only after the T-stage movement relation licenses it. Gemini also separates Agree from Movement in `visualRelations`, which is linguistically right: Agree is a dependency, but it should not be drawn as a movement arrow.

The final null C is acceptable. It adds declarative clause typing, but it is not the only possible analysis of such a small sentence. The main limitation is compactness: Gemini's three stages are enough here, but this level of compression would not be enough evidence for a sentence with embedding or a long-distance dependency.

## Claude Opus 4.8 Low

Claude returned the cleanest low-effort output. It built the proper-name DP, selected the intransitive predicate, merged the subject with the verbal domain, introduced T, moved the subject, and closed the clause with a null C. The render is stable and visually ordinary.

| Replay | Canopy | Notes |
| --- | --- | --- |
| ![Claude low reasoning replay](../assets/provider-reasoning-effort-mia-laughed-2026-06-03/claude-low-replay.gif) | ![Claude low reasoning canopy](../assets/provider-reasoning-effort-mia-laughed-2026-06-03/claude-low-canopy.png) | ![Claude low reasoning notes](../assets/provider-reasoning-effort-mia-laughed-2026-06-03/claude-low-notes.png) |

### Linguistic Audit

Claude's output is the easiest to follow in this small run. It starts from lexical selection, builds the verbal projection, adds T, and then moves the subject to the clausal subject position.

There is one linguistic choice to notice: Claude represents the proper name directly as D rather than as a full DP shell in the earliest stage, and its verbal projection is labeled V rather than vP. For this tiny sentence, that is not a serious analytic failure if read as a compact Bare Phrase Structure notation. It preserves the core claims: `Mia` is the sole argument of an unergative predicate, T supplies finite clausal structure, and the subject raises to satisfy the T-domain requirement.

Claude does not add a null declarative C, which is fine here. The final TP can be treated as the converged clause for this smoke sentence. Compared with Gemini, Claude is less explicit about clausal typing but clearer about the stepwise growth of the derivation.

## GPT-5.5 Low

GPT returned a compact parse with one model-output defect: it labeled phrasal projection nodes with their heads. For example, the raw output used `id: "DP1"` with `label: "D"`. Babel now leaves that authored label visible instead of correcting it from the id. GPT also placed an unrendered Agree relation before the movement relation in `visualRelations`. The old renderer filtered out Agree, then used the filtered relation index as if it were the original authored relation index. That made the movement frame disappear.

The current renderer now preserves the original relation index before filtering. It also treats same-stage movement targets as pending until the authored movement relation frame fires. That means the lower occurrence stays overt before movement, and the higher occurrence does not appear as an independent duplicate before movement.

| Replay | Canopy | Notes |
| --- | --- | --- |
| ![GPT low reasoning replay](../assets/provider-reasoning-effort-mia-laughed-2026-06-03/gpt-low-replay.gif) | ![GPT low reasoning canopy](../assets/provider-reasoning-effort-mia-laughed-2026-06-03/gpt-low-canopy.png) | ![GPT low reasoning notes](../assets/provider-reasoning-effort-mia-laughed-2026-06-03/gpt-low-notes.png) |

### Linguistic Audit

GPT's linguistic analysis is intelligible. It correctly treats `laughed` as an intransitive predicate with no internal complement, places `Mia` as the external argument of the v-domain, then introduces finite T with past, EPP, agreement, and subject raising. It also correctly avoids inventing an extra overt tense token; the finite verbal form is realized on `laughed`.

The syntax of `Mia laughed.` is not the problem; the authored tree labels are. GPT says in prose that the proper name projects a DP, and its node ids also say DP/TP/vP, but the visible labels on those phrasal nodes are the head labels: `DP1` is labeled `D`, `TP1` is labeled `T`, and `vP1` is labeled `v`. The tree therefore says something narrower than the prose. Babel should preserve that mismatch as model evidence instead of repairing it in the renderer.

GPT's stage granularity is also compressed. The second stage already contains both the lower silent occurrence and the higher pronounced occurrence. That is linguistically acceptable only because the same stage explicitly authors the movement relation. The renderer therefore has to replay the lifecycle carefully: lower occurrence active first, movement relation fires, then lower occurrence becomes silent. After the renderer fixes, the saved render does that.

## Renderer Lessons

This run fixed two general renderer problems:

1. Authored relation indexes are now preserved before filtering visual relations. If a non-rendered relation such as Agree appears before movement, the movement relation still gets the correct authored index.
2. Movement-target projection steps are folded into the movement frame when they are only the target side of an explicit movement relation. This prevents a moved item from appearing overtly in the landing site before movement.

These are renderer fixes. They do not add syntax. They preserve the model's authored objects and relation anchors while enforcing Babel's replay lifecycle.

The `DP1` / `D` mismatch is not a renderer fix. It is a model-output defect. Babel should not repair it silently in the renderer.

## What This Means

For now, low effort works as a smoke-test setting, not as the default for hard Babel derivations.

The practical next step is a graded effort ladder:

- keep low effort for very small smoke probes;
- test medium on simple classroom sentences;
- keep high or stronger effort for benchmark-grade sentences until repeated evidence shows lower effort preserves derivational quality.

It was still a useful result. The renderer now handles a failure class that previously made good model output look broken, and all three frontier routes produced a saved, inspectable low-effort derivation for the simplest possible clause.

## Saved Local Artifacts

| Route | Artifact folder |
| --- | --- |
| Gemini | `.local-tests/provider-effort-2026-06-03-gemini-low-mia-laughed-prompt-floor-removed` |
| Claude | `.local-tests/provider-effort-2026-06-03-claude-low-mia-laughed` |
| GPT | `.local-tests/provider-effort-2026-06-03-gpt-low-mia-laughed` |

Verification commands run after the renderer fixes:

```powershell
node scripts\verifyReplayRegression.mjs .local-tests\provider-effort-2026-06-03-gemini-low-mia-laughed-prompt-floor-removed\render-gemini-low-current
node scripts\verifyReplayRegression.mjs .local-tests\provider-effort-2026-06-03-claude-low-mia-laughed\render-claude-low-current
node scripts\verifyReplayRegression.mjs .local-tests\provider-effort-2026-06-03-gpt-low-mia-laughed\render-gpt-low-current
npm.cmd run build
```

All four checks passed.
