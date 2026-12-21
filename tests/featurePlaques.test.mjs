import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { planItemOwnsRelationMoment, planItemRelationRefs } from '../replay/relations/renderPlan.ts';
import { visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import { featureSharingVinePath, featureSharingVinePaths } from '../replay/relations/markGeometry.ts';
import fs from 'node:fs';
import { buildTier2FacetEvidence } from '../replay/relations/relationEvidence.ts';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { recoverNamedFeatureLicensing } from '../replay/relations/featureLicensingEvidence.ts';
import { collectionPlaque, featurePlaqueAssignment } from '../replay/relations/featureComposition.ts';
import { preparePlaqueTextLayout } from '../replay/relations/plaqueTextLayout.ts';
import { rawCases } from '../docs/design/visual-relations-lab-cards.ts';

const leaf = (id, label, word) => ({ id, label, ...(word ? { word } : {}) });
const forest = [{ id: 'cp', label: 'CP', children: [leaf('who', 'DP', 'who'), { id: 'cbar', label: "C'", children: [
  leaf('c', 'C'), { id: 'ip', label: 'IP', children: [leaf('subject', 'NP', 'teacher'), leaf('infl', 'I', 'si')] }] }] }];
const items = relation => compileRelationRenderPlan([{ statement: '', stageRecord: '', relations: [relation], workspaceForest: forest }])
  .frames[0].items;
const connectors = relation => items(relation).filter(item => item.kind === 'directed-path')
  .map(item => [item.fromNodeId, item.toNodeId, item.label]);

// Francis approved on 27 Oct 2026 (relayed by the coordinating agent) that one feature
// label such as +wh or +hon between two dependency participants draws a dependency
// with that label on its connector.
test('one feature label between a head and its specifier draws a labelled dependency', () => {
  for (const relation of ['spec-head-agreement', 'wh-criterion', 'An unfamiliar name']) {
    assert.deepEqual(connectors({ relation, anchors: { specifier: 'who', head: 'c' }, values: { feature: '+wh' } }),
      [['c', 'who', '+wh']], relation);
  }
  assert.deepEqual(connectors({ relation: 'Spec-head honorific agreement', anchors: { controller: 'subject', target: 'infl' },
    values: { feature: '+hon' } }), [['infl', 'subject', '+hon']]);
});

test('a feature label that is prose, or competes with another, draws no dependency', () => {
  for (const values of [{ feature: 'operator binding (aL)' }, { features: 'unrelated description' }, { feature: '+wh', featureMark: '+Q' }]) {
    assert.deepEqual(connectors({ relation: 'spec-head-agreement', anchors: { specifier: 'who', head: 'c' }, values }), [], JSON.stringify(values));
  }
  assert.deepEqual(connectors({ relation: 'spec-head-agreement', anchors: { specifier: 'who', head: 'who' }, values: { feature: '+wh' } }), []);
  assert.deepEqual(connectors({ relation: 'c-selection', anchors: { selector: 'c', selectee: 'ip' }, values: { feature: '+finite' } }), []);
});

const neutral = relation => items(relation).every(item => item.kind === 'fallback');

test('a Case claim that also carries a feature label stays a Case claim, not a labelled dependency', () => {
  // The label alone is a dependency's whole content; beside a Case literal it is not.
  assert(neutral({ relation: 'Case assignment', anchors: { specifier: 'subject', head: 'infl' },
    values: { case: 'nominative', feature: '+wh' } }));
  assert(neutral({ relation: 'Case', anchors: { head: 'infl', specifier: 'subject' }, values: { feature: '+hon', case: 'nom' } }));
});

test('only a signed feature is a label; a bare word states no feature value', () => {
  for (const feature of ['yes', 'no', 'none', 'false', 'unvalued', 'Rel', '±wh', '-']) {
    assert(neutral({ relation: 'spec-head agreement', anchors: { specifier: 'who', head: 'c' }, values: { feature } }), feature);
  }
  for (const feature of ['-wh', '−wh', '[+Q]']) {
    assert.deepEqual(connectors({ relation: 'spec-head agreement', anchors: { specifier: 'who', head: 'c' }, values: { feature } }),
      [['c', 'who', feature]], feature);
  }
  // A probe and goal already draw their connector; an unsigned label stays beside it, as before.
  const probeGoal = items({ relation: 'relAgree', anchors: { probe: 'c', goal: 'who' }, values: { feature: 'rel' } });
  assert.deepEqual(probeGoal.filter(item => item.kind === 'directed-path').map(item => item.label ?? null), [null]);
  assert(probeGoal.some(item => item.kind === 'fallback'));
});

test('a signed label is a feature only when letters follow the sign', () => {
  // On 50c09be '+1-555-0100' and '+3' drew as feature labels between a head and its specifier.
  for (const feature of ['+1-555-0100', '+3', '+3sg', '+wh+', '+wh.', '+wh:3', '[+3]', '->']) {
    assert(neutral({ relation: 'spec-head agreement', anchors: { specifier: 'who', head: 'c' }, values: { feature } }), feature);
  }
  for (const feature of ['+wh', '[+Q]', '-EPP', '+uwh']) {
    assert.deepEqual(connectors({ relation: 'spec-head agreement', anchors: { specifier: 'who', head: 'c' }, values: { feature } }),
      [['c', 'who', feature]], feature);
  }
});

describe('Persistence across stages', () => {
  const agreement = { relation: 'Agree', anchors: { probe: 'tFinite', goal: 'dLower' }, values: { person: 'third', number: 'plural' } };
  const forest = (label, ids = {}) => [{ id: 'clause', label: 'TP', children: [
    { id: ids.probe ?? 'tFinite', label, lineageId: ids.lineage ?? 'tense', silent: true },
    { id: ids.goal ?? 'dLower', label: 'DP', lineageId: 'subject', word: 'children' }
  ] }];
  const stage = (label, relations = [], ids) => ({
    statement: 'A completed state', stageRecord: 'The authored record.', workspaceForest: forest(label, ids), relations
  });
  const stages = (later = agreement, ids) => [
    stage('T'), stage('T'),
    stage('T [present; person:3, number:plural; EPP]', [agreement]),
    stage('T [present; person:3, number:plural; EPP satisfied]', [later], ids)
  ];
  const plaques = items => items.filter(item => item.kind === 'node-plaque' && item.plaqueStyle === 'feature');

  test('a changed T label does not duplicate an unchanged persistent Agree plaque', () => {
    const input = stages(), before = structuredClone(input), plan = compileRelationRenderPlan(input);
    const first = plaques(plan.frames[2].items), final = plaques(plan.frames[3].items);
    assert.equal(first.length, 1);
    assert.equal(final.length, 1);
    assert.deepEqual(final[0].rows, [{ label: 'person', value: 'third' }, { label: 'number', value: 'plural' }]);
    assert.deepEqual(final[0].anchorNodeIds, ['tFinite']);
    assert.deepEqual(planItemRelationRefs(final[0]).map(ref => [ref.stageIndex, ref.relationIndex]), [[2, 0], [3, 0]]);
    assert.deepEqual(planItemRelationRefs(first[0]).map(ref => [ref.stageIndex, ref.relationIndex]), [[2, 0]], 'future ownership cannot leak into earlier frames');
    for (const stageIndex of [2, 3]) assert(planItemOwnsRelationMoment(final[0], stageIndex, 0));
    assert.equal(planItemOwnsRelationMoment(final[0], 3, 1), false);
    assert.equal(plaques(visiblePlanFrameItems(plan, 2, new Set())).length, 0);
    assert.equal(plaques(visiblePlanFrameItems(plan, 2, new Set([0]), 0)).length, 1);
    assert.equal(plaques(visiblePlanFrameItems(plan, 3, new Set())).length, 1, 'the old claim persists before its restatement');
    assert.equal(plaques(visiblePlanFrameItems(plan, 3, new Set([0]), 0)).length, 1);
    assert.equal(final[0].title, first[0].title, 'consolidation keeps the original heading and does not reveal a future label early');
    assert.deepEqual(input, before);
  });

  test('different feature values, goals and occurrence lineages remain separate claims', () => {
    for (const [later, ids, extraNodes] of [
      [{ ...agreement, values: { person: 'third', number: 'singular' } }, {}, []],
      [{ ...agreement, anchors: { probe: 'tOther', goal: 'dLower' } }, {}, [{ id: 'tOther', label: 'T', lineageId: 'tense' }]],
      [{ ...agreement, anchors: { probe: 'tFinite', goal: 'dOther' } }, {}, [{ id: 'dOther', label: 'DP', lineageId: 'subject' }]],
      [agreement, { lineage: 'another-tense-occurrence' }, []]
    ]) {
      const input = stages(later, ids);
      input[3].workspaceForest[0].children.push(...extraNodes);
      const plan = compileRelationRenderPlan(input), final = plaques(plan.frames[3].items);
      assert.equal(final.length, 2, JSON.stringify({ later, ids }));
      assert(final.every(item => planItemRelationRefs(item).length === 1));
      assert.equal(plaques(visiblePlanFrameItems(plan, 3, new Set())).length, 1);
      assert.equal(plaques(visiblePlanFrameItems(plan, 3, new Set([0]), 0)).length, 2);
    }
  });

  test('disappeared exact participants are not replaced by their lineage siblings', () => {
    const later = { ...agreement, anchors: { probe: 'replacementT', goal: 'dLower' } };
    const plan = compileRelationRenderPlan(stages(later, { probe: 'replacementT' }));
    const final = plaques(plan.frames[3].items);
    assert.equal(final.length, 1);
    assert.deepEqual(final[0].anchorNodeIds, ['replacementT']);
    assert.deepEqual(planItemRelationRefs(final[0]).map(ref => [ref.stageIndex, ref.relationIndex]), [[3, 0]]);
    assert.equal(plaques(visiblePlanFrameItems(plan, 3, new Set())).length, 0);
    assert(plan.diagnostics.some(diagnostic => diagnostic.kind === 'anchor-vanished'));
  });

  test('FeatureBundle replacement still happens only at its owning moment', () => {
    const bundle = { relation: 'FeatureBundle', anchors: { bearer: 'tFinite' }, values: { person: 'third', number: 'plural' } };
    const input = stages();
    input[2].relations = [bundle];
    input[3].relations = [{ ...bundle, relation: 'featurebundle' }];
    const plan = compileRelationRenderPlan(input);
    const before = plaques(visiblePlanFrameItems(plan, 3, new Set()));
    const after = plaques(visiblePlanFrameItems(plan, 3, new Set([0]), 0));
    assert.equal(before.length, 1);
    assert.equal(after.length, 1);
    assert.deepEqual(planItemRelationRefs(before[0]).map(ref => [ref.stageIndex, ref.relationIndex]), [[2, 0]]);
    assert.deepEqual(planItemRelationRefs(after[0]).map(ref => [ref.stageIndex, ref.relationIndex]), [[3, 0]]);
    assert.equal(before[0].title.includes('satisfied'), false);
    assert.equal(after[0].title.includes('satisfied'), true);
    assert.equal(plaques(visiblePlanFrameItems(plan, 3, null)).length, 1);
  });
});

const orchard = [{ x: 218.7, y: 559 }, { x: 653.7, y: 763 }, { x: 1090.6, y: 1171 }, { x: 1524.3, y: 1171 }];
const orchardTip = { x: 871.8, y: 1305 };
const staggered = [{ x: 1818, y: 2051 }, { x: 1364.1, y: 1206.6 }, { x: 2728.7, y: 1839.9 }];
const staggeredTip = { x: 1970.3, y: 2185 };

// Read the emitted SVG, including any vertical departure, independently of the
// routing implementation. Compare horizontal order at dense common y samples.
const points = path => {
  const n = path.match(/-?\d+(?:\.\d+)?/g).map(Number);
  const start = { x: n[0], y: n[1] };
  const stem = path.includes(' L ');
  const offset = stem ? 4 : 2;
  const bend = stem ? { x: n[2], y: n[3] } : start;
  const c1 = { x: n[offset], y: n[offset + 1] };
  const c2 = { x: n[offset + 2], y: n[offset + 3] };
  const tip = { x: n[offset + 4], y: n[offset + 5] };
  return [start, ...Array.from({ length: 401 }, (_, i) => {
    const t = i / 400, u = 1 - t;
    return { x: u ** 3 * bend.x + 3 * u ** 2 * t * c1.x + 3 * u * t ** 2 * c2.x + t ** 3 * tip.x,
      y: u ** 3 * bend.y + 3 * u ** 2 * t * c1.y + 3 * u * t ** 2 * c2.y + t ** 3 * tip.y };
  })];
};
const crossings = paths => {
  const curves = paths.map(points).sort((a, b) => a[0].x - b[0].x);
  const xAt = (curve, y) => {
    const j = curve.findIndex(p => p.y >= y);
    if (j <= 0) return curve[0].x;
    const a = curve[j - 1], b = curve[j];
    return a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y);
  };
  return curves.some((left, i) => {
    const right = curves[i + 1];
    if (!right || left[0].x === right[0].x) return false;
    const low = Math.max(left[0].y, right[0].y), high = left.at(-1).y;
    return Array.from({ length: 1000 }, (_, sample) => low + (high - low) * sample / 1000)
      .some(y => xAt(left, y) > xAt(right, y) + 0.05);
  });
};

test('Orchard D5 keeps its accepted vine paths byte for byte', () => {
  assert.deepEqual(featureSharingVinePaths(orchard, orchardTip), orchard.map(start => featureSharingVinePath(start, orchardTip)));
});

test('staggered bearers meet only at the shared point, including mirrored and reordered groups', () => {
  assert(crossings(staggered.map(start => featureSharingVinePath(start, staggeredTip))), 'control reproduces the reported crossing');
  for (const mirror of [1, -1]) {
    const starts = staggered.map(p => ({ x: mirror * p.x, y: p.y }));
    const tip = { ...staggeredTip, x: mirror * staggeredTip.x };
    const paths = featureSharingVinePaths(starts, tip);
    assert.equal(crossings(paths), false);
    assert.deepEqual(featureSharingVinePaths([...starts].reverse(), tip).reverse(), paths);
    paths.forEach((path, i) => {
      assert.deepEqual(points(path)[0], starts[i]);
      assert.deepEqual(points(path).at(-1), tip);
    });
  }
});

test('two, four and six staggered vines remain ordered without changing their convergence', () => {
  for (const heights of [[0, 1000], [0, 950, 500, 1000], [0, 1500, 10, 1400, 20, 1000]]) {
    const starts = heights.map((y, i) => ({ x: i * 200, y }));
    const tip = { x: (starts.length - 1) * 100, y: Math.max(...heights) + 134 };
    const paths = featureSharingVinePaths(starts, tip);
    assert.equal(crossings(paths), false);
    assert(paths.every(path => JSON.stringify(points(path).at(-1)) === JSON.stringify(tip)));
  }
});

// Sample any emitted vine (M, then L and C commands) independently of the router.
const route = path => {
  const tokens = path.match(/[MLC]|-?\d+(?:\.\d+)?/g);
  let index = 0, at;
  const read = () => ({ x: Number(tokens[index++]), y: Number(tokens[index++]) });
  const samples = [];
  while (index < tokens.length) {
    const command = tokens[index++];
    if (command === 'M' || command === 'L') {
      const to = read();
      if (at) for (let i = 1; i <= 50; i++) samples.push({ x: at.x + (to.x - at.x) * i / 50, y: at.y + (to.y - at.y) * i / 50 });
      else samples.push(to);
      at = to;
    } else {
      const c1 = read(), c2 = read(), to = read();
      for (let i = 1; i <= 200; i++) {
        const t = i / 200, u = 1 - t;
        samples.push({ x: u ** 3 * at.x + 3 * u ** 2 * t * c1.x + 3 * u * t ** 2 * c2.x + t ** 3 * to.x,
          y: u ** 3 * at.y + 3 * u ** 2 * t * c1.y + 3 * u * t ** 2 * c2.y + t ** 3 * to.y });
      }
      at = to;
    }
  }
  return samples;
};
const inside = (point, rect) => point.x > rect.x && point.x < rect.x + rect.width && point.y > rect.y && point.y < rect.y + rect.height;

// performance/german-embedded.json: "den schwierigen Bericht". The determiner's
// word sits directly above the long adjective, whose word spans the shared point.
const den = { x: 5362, y: 2934, width: 136, height: 42 };
const bericht = { x: 5966, y: 3374, width: 201, height: 42 };
const schwierigen = { x: 5366, y: 3594, width: 353, height: 53 };
const germanWords = [den, bericht, schwierigen];
const germanStarts = germanWords.map(rect => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height + 22 }));
const germanTip = { x: (germanStarts[0].x + germanStarts[1].x + germanStarts[2].x) / 3, y: schwierigen.y + schwierigen.height + 156 };

test('a vine passes beside another bearer\'s word instead of through it', () => {
  const accepted = featureSharingVinePaths(germanStarts, germanTip);
  assert(route(accepted[0]).some(point => inside(point, schwierigen)), 'control reproduces the vine through schwierigen');
  const paths = featureSharingVinePaths(germanStarts, germanTip, germanWords);
  paths.forEach((path, i) => {
    const samples = route(path);
    germanWords.forEach((word, j) => {
      if (i === j) return;
      const clearance = { x: word.x - 21, y: word.y - 21, width: word.width + 42, height: word.height + 42 };
      assert(!samples.some(point => inside(point, clearance)), `vine ${i} keeps its gap from word ${j}`);
    });
    assert.deepEqual(samples[0], germanStarts[i]);
    assert.deepEqual(samples.at(-1), { x: Number(germanTip.x.toFixed(1)), y: germanTip.y });
  });
  // Vines that never met another word keep their accepted paths.
  assert.deepEqual(paths.slice(1), accepted.slice(1));
  // The rerouted vine stays on its own side, keeping the group's horizontal order.
  const xAt = (samples, y) => samples.reduce((best, point) => Math.abs(point.y - y) < Math.abs(best.y - y) ? point : best).x;
  const sampled = paths.map(route);
  for (let y = germanStarts[2].y; y < germanTip.y - 6; y += 4) {
    const [left, right, middle] = sampled.map(samples => xAt(samples, y));
    assert(left < middle && middle < right, `horizontal order at y ${y}`);
  }
});

test('vines clear of every word keep their accepted paths', () => {
  const words = orchard.map(start => ({ x: start.x - 60, y: start.y - 64, width: 120, height: 42 }));
  assert.deepEqual(featureSharingVinePaths(orchard, orchardTip, words), featureSharingVinePaths(orchard, orchardTip));
  const staggeredWords = staggered.map(start => ({ x: start.x - 80, y: start.y - 64, width: 160, height: 42 }));
  assert.deepEqual(featureSharingVinePaths(staggered, staggeredTip, staggeredWords), featureSharingVinePaths(staggered, staggeredTip));
});

describe('Feature licensing evidence', () => {
  const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/japanese-topic-feature.json', import.meta.url)));
  const node = (id, children = []) => ({ id, label: 'X', children });
  const forest = [node('root', [node('recipient', [node('particle')]), node('source'), node('other')])];
  const relation = () => ({ relation: 'topic-feature licensing', anchors: { licenser: 'source', topic: 'recipient', particle: 'particle' },
    values: { feature: 'topic' } });
  const stage = (claim, workspaceForest = forest) => ({ statement: '', stageRecord: '', workspaceForest, relations: [claim] });
  const itemsFor = (claim, workspaceForest = forest) => compileRelationRenderPlan([stage(claim, workspaceForest)]).frames[0].items;
  const scopeFor = (claim, currentForest = forest) => recoverNamedFeatureLicensing(buildTier2FacetEvidence({ relation: claim, currentForest }));
  const featureItems = items => items.filter(item => item.tier2FacetId === 'feature.dependency');

  function assertFeature(items, source, target, label, value) {
    const features = featureItems(items);
    const plaque = features.find(item => item.plaqueStyle === 'feature');
    const paths = features.filter(item => item.kind === 'directed-path');
    assert(plaque);
    assert.deepEqual(plaque.anchorNodeIds, [source]);
    assert.deepEqual(plaque.rows, [{ label, value }]);
    assert.equal(plaque.title, undefined);
    assert.equal(preparePlaqueTextLayout(plaque, { variant: 'feature' }).title, undefined);
    assert.equal(featurePlaqueAssignment(items, items.indexOf(plaque)), undefined);
    assert.equal(paths.length, 1);
    assert.equal(paths[0].pathStyle, 'case-agree', 'the existing generic feature connector is reused');
    assert.equal(paths[0].fromNodeId, source);
    assert.equal(paths[0].toNodeId, target);
    assert.deepEqual(paths[0].featureRow, { label, value });
    assert.equal(collectionPlaque(items, paths[0])?.item, plaque);
    assert(!features.some(item => item.pathStyle === 'case-assignment' || item.kind === 'trajectory'));
  }

  test('saved Japanese topic licensing owns one literal feature plaque and exact recipient connector', () => {
    const original = structuredClone(fixture.stage);
    const index = fixture.provenance.relationIndex;
    const plan = compileRelationRenderPlan([fixture.stage]);
    const items = plan.frames[0].items.filter(item => item.relationRef.relationIndex === index);
    assertFeature(items, 'top', 'taroK1', 'feature', 'topic');
    assert(!featureItems(visiblePlanFrameItems(plan, 0, new Set([0]))).some(item => item.relationRef.relationIndex === index));
    assertFeature(visiblePlanFrameItems(plan, 0, new Set([0, index])).filter(item => item.relationRef.relationIndex === index),
      'top', 'taroK1', 'feature', 'topic');
    const dispatch = dispatchRelationClaims({ relation: fixture.stage.relations[index], currentForest: fixture.stage.workspaceForest,
      stageIndex: 0, relationIndex: index });
    assert.equal(dispatch.facets.filter(facet => facet.recipe.id === 'feature.dependency').length, 1);
    const particle = dispatch.evidenceCoverage.fields.find(field => field.field === 'anchors' && field.key === 'particle');
    assert.deepEqual(particle.recognizedBy, [], 'the particle is context, not a second recipient or inferred movement');
    assert.deepEqual(fixture.stage, original);
  });

  test('named feature licensing preserves arbitrary participant and feature names without a topic special case', () => {
    for (const [participant, literal] of [['topic', 'aboutness: established'], ['focus', '[contrast: +]'], ['談話', '自由な素性']]) {
      for (const source of ['licenser', 'licensor', 'licensingHead', 'embeddedLicensor']) {
        const claim = { relation: `${participant}-feature licensing`, anchors: { [source]: 'source', [participant]: 'recipient' },
          values: { feature: literal } };
        const original = structuredClone(claim);
        assertFeature(itemsFor(claim), 'source', 'recipient', 'feature', literal);
        assert.deepEqual(claim, original);
      }
    }
  });

  test('an explicit feature-licensing recipient uses the same claim without a named subtype', () => {
    for (const target of ['licensee', 'licensed phrase', 'feature target']) {
      const claim = { relation: 'feature licensing', anchors: { licenser: 'source', [target]: 'recipient' }, values: { feature: 'open feature' } };
      assertFeature(itemsFor(claim), 'source', 'recipient', 'feature', 'open feature');
    }
  });

  test('labels and node annotations alone cannot create a licensed feature or identify its source', () => {
    const base = relation();
    const claims = [
      { ...base, values: {} },
      { ...base, values: { feature: '' } },
      { ...base, values: { feature: ['topic', 'focus'] } },
      { ...base, values: { label: 'topic' } },
      { ...base, values: { feature: 'topic', featureLabel: 'focus' } },
      { ...base, anchors: { topic: 'recipient', particle: 'particle' } },
      { ...base, anchors: { head: 'source', topic: 'recipient' } },
      { ...base, anchors: { licenser: 'source', otherTopic: 'recipient' } },
      { ...base, relation: 'topic licensing' },
      { ...base, relation: 'An account of topic-feature licensing' },
      { ...base, relation: 'feature annotation' }
    ];
    const annotated = structuredClone(forest); annotated[0].children[0].label = 'K[topic]';
    for (const claim of claims) {
      assert.equal(scopeFor(claim, annotated).length, 0, JSON.stringify(claim));
      assert.equal(featureItems(itemsFor(claim, annotated)).length, 0, JSON.stringify(claim));
    }
  });

  test('ambiguous, identical, duplicate and absent endpoints never gain a dependency', () => {
    const base = relation();
    for (const anchors of [
      { ...base.anchors, licensor: 'other' },
      { ...base.anchors, source: 'other' },
      { ...base.anchors, recipient: 'other' },
      { ...base.anchors, Topic: 'other' },
      { ...base.anchors, topic: ['recipient', 'other'] },
      { ...base.anchors, topic: 'source' },
      { ...base.anchors, topic: 'missing' },
      { ...base.anchors, licenser: 'missing' }
    ]) assert.equal(scopeFor({ ...base, anchors }).length, 0, JSON.stringify(anchors));
    const duplicate = [...structuredClone(forest), node('recipient')];
    assert.equal(scopeFor(base, duplicate).length, 0);
    assert.equal(featureItems(itemsFor(base, duplicate)).length, 0);
  });

  test('Case and paired feature-value notation are never recast as generic feature licensing', () => {
    const base = relation();
    for (const values of [{ feature: 'Case' }, { feature: 'structural case' }, { feature: 'Case', value: 'nominative' },
      { feature: 'Number', value: 'plural' }, { feature: 'topic', case: 'nominative' }, { feature: 'topic', features: 'focus' }])
      assert.equal(scopeFor({ ...base, values }).length, 0, JSON.stringify(values));
    const literal = { ...base, values: { feature: 'Case: nominative' } };
    assertFeature(itemsFor(literal), 'source', 'recipient', 'feature', 'Case: nominative');
    assert(!itemsFor(literal).some(item => item.pathStyle === 'case-assignment'),
      'a literal row containing Case notation cannot acquire independent Case semantics');
  });

  test('denied, conditional and unresolved licensing remains neutral even with complete positive-looking participants', () => {
    const base = relation();
    for (const prefix of ['No', 'Not', 'Required', 'Pending', 'Failed', 'Blocked', 'Hypothetical', 'Conditional', 'Unestablished', 'Possible']) {
      const claim = { ...base, relation: `${prefix} topic-feature licensing` };
      assert.equal(featureItems(itemsFor(claim)).length, 0, claim.relation);
    }
    for (const suffix of ['; licensing failed', ' and no topic licensing', ' if possible', ' unless blocked']) {
      const claim = { ...base, relation: `${base.relation}${suffix}` };
      assert.equal(featureItems(itemsFor(claim)).length, 0, claim.relation);
    }
    for (const outcome of ['pending', 'failed', 'blocked', 'not established', 'possibly licensed', 'unknown']) {
      const claim = { ...base, values: { ...base.values, outcome } };
      assert.equal(featureItems(itemsFor(claim)).length, 0, outcome);
    }
    const positive = { ...base, values: { ...base.values, outcome: 'licensed' } };
    assertFeature(itemsFor(positive), 'source', 'recipient', 'feature', 'topic');
    assert.equal(featureItems(itemsFor(positive)).find(item => item.kind === 'directed-path').outcome, 'licensed');
  });

  test('malformed exact Tier-1 records cannot be repaired by this evidence scope', () => {
    for (const name of ['Agree', 'CaseAssignment']) {
      const claim = { ...relation(), relation: name };
      assert.equal(featureItems(itemsFor(claim)).length, 0);
    }
  });
});

describe('Nominal concord ownership', () => {
  const forest = [{ id: 'dp', label: 'DP', children: [
    { id: 'd', label: 'D', word: 'these' }, { id: 'n', label: 'N', word: 'books' }
  ] }];
  const relation = { relation: 'determiner–nominal number agreement',
    anchors: { determiner: 'd', nominalHead: 'n' }, values: { number: 'plural' } };
  const dispatch = record => dispatchRelationClaims({ relation: record, currentForest: forest, stageIndex: 0, relationIndex: 0 });
  const items = record => compileRelationRenderPlan([{ statement: '', stageRecord: '', workspaceForest: forest, relations: [record] }]).frames[0].items;
  const recipes = record => dispatch(record).facets.map(facet => facet.recipe.id);

  test('an explicit agreeing-item inventory shares literal features within its authored nominal domain', () => {
    const nodes = [{ ...forest[0], children: [...forest[0].children, { id: 'a', label: 'A', word: 'new' }] }];
    const base = { relation: 'nominal concord', anchors: { agreeingItems: ['d', 'a', 'n'], nominal: 'dp' },
      values: { features: 'plural; nominative declensional forms' } };
    const inspect = (r, currentForest = nodes) => {
      const result = dispatchRelationClaims({ relation: r, currentForest, stageIndex: 0, relationIndex: 0 });
      const frame = compileRelationRenderPlan([{ statement: '', stageRecord: '', workspaceForest: currentForest, relations: [r] }]).frames[0];
      return { result, vines: frame.items.filter(item => item.linkStyle === 'feature-sharing') };
    };
    const before = structuredClone(base), { result, vines } = inspect(base);
    assert.equal(vines.length, 1);
    assert.deepEqual(vines[0].pairs, [{ fromNodeId: 'd', toNodeId: 'a' }, { fromNodeId: 'a', toNodeId: 'n' }]);
    assert(!result.facets.some(facet => facet.recipe.id === 'feature.dependency'));
    assert.deepEqual(base, before);
    assert.deepEqual(result.evidenceCoverage.fields.find(field => field.key === 'nominal').unrecoveredItemIndices, [0]);
    for (const r of [
      { ...base, relation: 'possible nominal concord' }, { ...base, relation: 'a nominal observation' },
      { ...base, values: {} }, { ...base, values: { features: '' } },
      { ...base, anchors: { ...base.anchors, controller: 'n' } },
      { ...base, anchors: { ...base.anchors, agreeingItems: ['d', 'd', 'n'] } },
      { ...base, anchors: { ...base.anchors, agreeingItems: ['d', 'missing'] } },
      { ...base, anchors: { ...base.anchors, nominal: 'n' } }
    ]) assert.equal(inspect(r).vines.length, 0, JSON.stringify(r));
    for (const currentForest of [
      [...nodes, { ...nodes[0].children[0] }],
      [{ ...nodes[0], label: 'CP' }],
      [{ ...nodes[0], children: [nodes[0].children[0], nodes[0].children[1], { id: 'clause', label: 'TP', children: [nodes[0].children[2]] }] }],
      [{ ...nodes[0], children: nodes[0].children.slice(0, 2) }, nodes[0].children[2]]
    ]) assert.equal(inspect(base, currentForest).vines.length, 0);
  });

  test('one nominal concord claim owns one vine without a second generic connector', () => {
    const before = structuredClone(relation);
    for (const record of [relation, { ...relation, values: { number: 'plural', gender: 'masculine' } },
      { ...relation, values: { ...relation.values, status: 'licensed' } }]) {
      assert(recipes(record).includes('feature-sharing'));
      assert(!recipes(record).includes('feature.dependency'));
      assert.equal(items(record).filter(item => item.linkStyle === 'feature-sharing').length, 1);
      assert(!items(record).some(item => item.pathStyle === 'case-agree'));
    }
    assert.deepEqual(relation, before);
  });

  test('an independently proved containing nominal stays context under open field names', () => {
    for (const key of ['caseDomain', 'featureDomain', 'nominalEnvelope']) {
      const record = { ...relation, anchors: { ...relation.anchors, [key]: 'dp' } };
      const original = structuredClone(record), result = dispatch(record);
      const vine = items(record).find(item => item.linkStyle === 'feature-sharing');
      assert.deepEqual(vine?.pairs, [{ fromNodeId: 'd', toNodeId: 'n' }]);
      assert.deepEqual(result.evidenceCoverage.fields.find(field => field.key === key).unrecoveredItemIndices, [0]);
      assert.deepEqual(record, original);
    }
    for (const anchors of [
      { ...relation.anchors, controller: 'dp' },
      { ...relation.anchors, source: 'dp' },
      { ...relation.anchors, caseDomain: 'missing' },
      { ...relation.anchors, caseDomain: ['dp', 'dp'] },
      { ...relation.anchors, caseDomain: 'n' }
    ]) assert(!recipes({ ...relation, anchors }).includes('feature-sharing'), JSON.stringify(anchors));
    const record = { ...relation, anchors: { ...relation.anchors, caseDomain: 'other' } };
    const currentForest = [...forest, { id: 'other', label: 'NP', children: [] }];
    assert(!dispatchRelationClaims({ relation: record, currentForest, stageIndex: 0, relationIndex: 0 })
      .facets.some(facet => facet.recipe.id === 'feature-sharing'));
  });

  test('failed nominal agreement keeps its outcome connector and cannot acquire a successful vine', () => {
    for (const status of ['failed', 'blocked', 'unlicensed']) {
      const record = { ...relation, values: { ...relation.values, status } };
      assert(recipes(record).includes('feature.dependency'));
      assert(!recipes(record).includes('feature-sharing'));
    }
    for (const status of ['pending', ['licensed', 'failed']])
      assert(!recipes({ ...relation, values: { ...relation.values, status } }).includes('feature-sharing'));
  });

  test('explicit directed roles and independent Case rows are not suppressed by nominal membership', () => {
    const directed = { relation: 'nominal agreement', anchors: { agreementHost: 'd', agreementController: 'n' }, values: { number: 'plural' } };
    assert(recipes(directed).includes('feature.dependency'));
    assert(!recipes(directed).includes('feature-sharing'));
    const both = { ...relation, values: { number: 'plural', case: 'accusative' } };
    assert(recipes(both).includes('feature.dependency'));
    assert(items(both).some(item => item.kind === 'node-plaque' && item.rows.some(row => row.value === 'accusative')));
    const extraDirection = { ...relation, anchors: { ...relation.anchors, licenser: 'n', recipient: 'd' }, values: { number: 'plural', case: 'accusative' } };
    assert(!recipes(extraDirection).includes('feature-sharing'));
  });

  test('undirected concord accepts a branching bare nominal container with the same exact ownership', () => {
    for (const label of ['N', 'D', 'K', 'NP', 'DP', 'KP']) {
      const workspaceForest = [{ ...forest[0], label }];
      const result = dispatchRelationClaims({ relation, currentForest: workspaceForest, stageIndex: 0, relationIndex: 0 });
      assert(result.facets.some(facet => facet.recipe.id === 'feature-sharing'), label);
    }
    for (const workspaceForest of [
      [{ id: 'clause', label: 'CP', children: structuredClone(forest[0].children) }],
      [{ id: 'nominal', label: 'D', children: [forest[0].children[0], { id: 'clause', label: 'TP', children: [forest[0].children[1]] }] }],
      [...structuredClone(forest), structuredClone(forest[0].children[1])],
      structuredClone(forest[0].children)
    ]) assert(!dispatchRelationClaims({ relation, currentForest: workspaceForest, stageIndex: 0, relationIndex: 0 })
      .facets.some(facet => facet.recipe.id === 'feature-sharing'));
    const directed = { relation: 'nominal concord', anchors: { controller: 'noun', targets: ['adjective'] }, values: { number: 'plural' } };
    const retained = [{ id: 'noun', label: 'N', word: 'books', children: [{ id: 'adjective', label: 'A', word: 'old' }] }];
    assert(dispatchRelationClaims({ relation: directed, currentForest: retained, stageIndex: 0, relationIndex: 0 })
      .facets.some(facet => facet.recipe.id === 'feature.dependency'));
  });
});

const collectFeaturePronunciationFailures = (
  node,
  inheritedSilent,
  context,
  failures
) => {
  if (!node) return;
  const silent = inheritedSilent || node.silent === true || node.ghost === true;
  const children = Array.isArray(node.children) ? node.children : [];
  if (children.length > 0) {
    children.forEach((child) => collectFeaturePronunciationFailures(
      child,
      silent,
      context,
      failures
    ));
    return;
  }

  const surface = String(node.word || node.label || '').trim();
  if (/^\[[^\]]+\]$/.test(surface) && !silent) {
    failures.push(`${context}: ${node.id || '(missing id)'} renders ${surface} as pronounced`);
  }
};

test('Atlas feature notation is silent in every Replay stage', () => {
  const failures = [];

  rawCases.forEach((card) => {
    (card.derivationStages || []).forEach((stage, stageIndex) => {
      (stage.workspaceForest || []).forEach((root) => collectFeaturePronunciationFailures(
        root,
        false,
        `${card.title} stage ${stageIndex + 1}`,
        failures
      ));
    });
  });

  assert.deepEqual(failures, []);
});
