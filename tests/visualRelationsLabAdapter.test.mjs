import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadTsx } from './helpers/loadTsx.mjs';
import * as orchard from '../docs/design/visual-relations-lab-cards.ts';

import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';

import {
  toRendererStages,
  validateLabRelations
} from '../docs/design/visual-relations-lab-adapter.ts';

const trees = new Map(Object.entries(orchard)
  .filter(([, value]) => typeof value?.id === 'string' && typeof value.label === 'string'));
const requiredOrchardCase = (cases, title) => {
  const card = cases.find(candidate => candidate.title === title);
  assert.ok(card, `missing executable Orchard fixture: ${title}`);
  return card;
};
const fixtureNodes = node => [node, ...(node.children ?? []).flatMap(fixtureNodes)];
const cardRelations = card => card.derivationStages.flatMap(stage => stage.relations ?? []);
const archetypeCode = card => card.archetype.split('.')[0];

test('the archived ACD fixture composes QR and ellipsis without dedicated machinery', () => {
  const card = requiredOrchardCase(orchard.rawCases, 'Antecedent-Contained Deletion');
  const plan = compileRelationRenderPlan(card.derivationStages);
  assert.deepEqual(plan.diagnostics, []);
  assert.deepEqual(plan.unregistered, []);
  assert.deepEqual(plan.frames.map(frame => frame.items.map(item => item.kind).sort()),
    [[], ['quantifier-raising'], ['ellipsis-site', 'quantifier-raising']]);
  const qr = plan.frames[1].items[0];
  assert.deepEqual(qr.relationRef.anchors, {
    pronouncedQP: 'qp_low_acd', lfQP: 'qp_high_acd', scopeDomain: 'tp_surface_acd'
  });
  const ellipsis = plan.frames[2].items.find(item => item.kind === 'ellipsis-site');
  assert.deepEqual(ellipsis.relationRef.anchors, {
    domain: 'vp_ellipsis_high_acd', antecedent: 'vp_matrix_acd'
  });
  assert.equal(ellipsis.relationRef.stageIndex, 2);
  assert.equal(plan.frames[2].items.find(item => item.kind === 'quantifier-raising').relationRef.stageIndex, 1,
    'the earlier QR claim persists while ellipsis receives its own relation moment');
});

test('Illicit Analysis has a canonical card with an open authored verdict label', () => {
  const card = requiredOrchardCase(orchard.rawCases, 'Illicit Analysis');
  assert.deepEqual(card.derivationStages[1].workspaceForest, card.derivationStages[2].workspaceForest,
    'the verdict does not change the assembled syntax');
  const plan = compileRelationRenderPlan(card.derivationStages);
  assert.deepEqual(plan.diagnostics, []);
  assert.deepEqual(plan.unregistered, []);
  assert.deepEqual(plan.frames.map(frame => frame.items.map(item => item.kind)), [[], [], ['analysis-verdict']]);
  const verdict = plan.frames[2].items[0];
  assert.equal(verdict.analysisNodeId, 'tp_illicit_analysis');
  assert.equal(verdict.judgment, '*');
  assert.equal(verdict.label, 'agreement');
  assert.equal(verdict.relationRef.stageIndex, 2);
  assert.equal(verdict.relationRef.values.outcome, 'illicit');
  assert.ok(verdict.relationRef.values.reason);
});

test('the Orchard archive references executable fixtures', () => {
  const archivedCodes = [...orchard.archivedExampleArchetypes];
  const cardCodes = orchard.rawCases.map(archetypeCode);
  assert.ok(archivedCodes.length > 0);

  archivedCodes.forEach((code) => {
    assert.equal(cardCodes.includes(code), true, `${code} must name an executable card`);
  });
});

test('each visual vocabulary entry renders a distinct specimen with self-contained SVG references', async () => {
  const { VisualVocabulary, visualPrimitiveNames } = await loadTsx('docs/design/visual-relations-vocabulary.tsx');
  const html = renderToStaticMarkup(React.createElement(VisualVocabulary));
  const cards = [...html.matchAll(/<article [^>]*data-production-primitive="([^"]+)"[^>]*>(.*?)<\/article>/gs)];
  assert.ok(cards.length > 0);
  assert.equal(cards.length, visualPrimitiveNames.length);
  assert.equal(new Set(cards.map(([, id]) => id)).size, cards.length);
  for (const [, name, card] of cards) {
    const drawing = card.replace(/<defs>.*?<\/defs>/gs, '');
    assert.match(drawing, /<(?:path|line|polyline|polygon|circle|ellipse|rect|text|canvas)\b/, name);
    for (const [, ref] of card.matchAll(/url\(#([^)]+)\)/g)) {
      assert.ok(card.includes(`id="${ref}"`), `${name} refers to a missing #${ref}`);
    }
  }
});

test('each Orchard anchor names a node of its own card, never a scalar chain or index', () => {
  for (const card of orchard.rawCases) {
    const nodeIds = new Set([card.data, ...card.derivationStages.flatMap(stage => stage.workspaceForest)]
      .flatMap(fixtureNodes).map(node => node.id));
    for (const relation of cardRelations(card)) {
      for (const anchors of [relation.anchors, relation.priorAnchors]) {
        for (const [role, value] of Object.entries(anchors ?? {})) {
          assert.ok(role !== 'chain' && role !== 'index', `${card.title}: scalar anchor ${role}`);
          for (const id of [value].flat()) assert.ok(nodeIds.has(id), `${card.title}: unresolved ${role} ${id}`);
        }
      }
    }
  }
});

const valuesTree = {
  id: 'tp',
  label: 'TP',
  children: [
    { id: 't_probe', label: 'T', children: [{ id: 't_terminal', label: '[uφ]', silent: true }] },
    { id: 'dp_goal', label: 'DP', children: [{ id: 'd_goal', label: 'D', word: 'The' }] }
  ]
};

const valuesStage = (relations) => [{
  statement: 'T agrees with the DP.',
  stageRecord: 'Agree relates the probe to the goal.',
  relations,
  workspaceForest: [valuesTree]
}];

test('values accept strings and string arrays and reject anything else', () => {
  const ok = validateLabRelations(valuesStage([{
    relation: 'FeatureBundle',
    anchors: { probe: 't_probe' },
    values: { 'uφ': '__ → 3PL', Case: ['NOM', 'NOM'], empty: '' }
  }]), valuesTree);
  assert.deepEqual(ok.issues, []);

  const wrongType = validateLabRelations(valuesStage([{
    relation: 'FeatureBundle',
    anchors: { probe: 't_probe' },
    values: { number: 3 }
  }]), valuesTree);
  assert.equal(wrongType.valid, false);
  assert.equal(wrongType.issues[0].kind, 'value_type');
  assert.match(wrongType.issues[0].detail, /number received number/);

  const emptyArray = validateLabRelations(valuesStage([{
    relation: 'FeatureBundle',
    anchors: { probe: 't_probe' },
    values: { nothing: [] }
  }]), valuesTree);
  assert.equal(emptyArray.issues[0].kind, 'value_empty_array');
});

test('a values literal that duplicates a node ID is flagged, never silently accepted', () => {
  const result = validateLabRelations(valuesStage([{
    relation: 'FeatureBundle',
    anchors: { probe: 't_probe' },
    values: { exponent: 'dp_goal' }
  }]), valuesTree);
  assert.equal(result.valid, false);
  assert.equal(result.issues[0].kind, 'value_matches_node_id');
});

test('priorAnchors resolve in the immediately preceding stage only', () => {
  const before = {
    id: 'tp',
    label: 'TP',
    children: [{ id: 'input_a', label: 'T' }, { id: 'input_b', label: 'v' }]
  };
  const after = { id: 'tp', label: 'TP', children: [{ id: 'fused_output', label: 'T+v' }] };
  const stagesWithTransition = [
    { statement: 'Two heads.', stageRecord: 'Both heads are present.', relations: [], workspaceForest: [before] },
    {
      statement: 'The heads fuse.',
      stageRecord: 'Fusion maps both input terminals onto one exponent.',
      relations: [{
        relation: 'Fusion',
        anchors: { output: 'fused_output' },
        priorAnchors: { inputs: ['input_a', 'input_b'] }
      }],
      workspaceForest: [after]
    }
  ];
  assert.deepEqual(validateLabRelations(stagesWithTransition, before).issues, []);

  const unresolved = structuredClone(stagesWithTransition);
  unresolved[1].relations[0].priorAnchors.inputs = ['fused_output'];
  const result = validateLabRelations(unresolved, before);
  assert.equal(result.issues[0].kind, 'prior_anchor_unresolved');

  const atStageZero = [structuredClone(stagesWithTransition[1])];
  const zeroResult = validateLabRelations(atStageZero, after);
  assert.ok(zeroResult.issues.some((issue) => issue.kind === 'prior_anchor_without_prior_stage'));
});

test('the renderer bridge carries complete relations entries', () => {
  const [bridged] = toRendererStages(valuesStage([{
    relation: 'FeatureBundle',
    anchors: { probe: 't_probe' },
    priorAnchors: { was: 't_probe' },
    values: { 'uφ': '3PL' }
  }]));
  assert.deepEqual(bridged.relations, [{
    relation: 'FeatureBundle',
    anchors: { probe: 't_probe' },
    priorAnchors: { was: 't_probe' },
    values: { 'uφ': '3PL' }
  }]);
});

test('Orchard trees are binary with labeled nodes and no terminal phrases', () => {
  for (const [name, root] of trees) {
    for (const node of fixtureNodes(root)) {
      assert.ok(node.id?.trim(), `${name}: node without id`);
      assert.ok(node.label?.trim(), `${name}: ${node.id} has no label`);
      if (/^[A-Za-z#]+[P']$/.test(node.label)) {
        assert.ok(node.children?.length && typeof node.word !== 'string', `${name}: ${node.id} is a terminal ${node.label}`);
      }
      assert.ok(!node.children || node.children.length <= 2, `${name}: ${node.id} has more than two children`);
    }
  }
});

test('every authored verbal projection belongs to a shell with an authored verbal head', () => {
  const headless = [];
  trees.forEach((root, fixtureName) => {
    const containsVerbalHead = (current) => (
      current.label === 'V'
      || current.label === 'v'
      || (current.children || []).some(containsVerbalHead)
    );
    const walk = (current, parent = null) => {
      const parentSuppliesHead = (
        (current.label === "V'" && parent?.label === 'VP' && (parent.children || []).some((child) => child.label === 'V'))
        || (current.label === "v'" && parent?.label === 'vP' && (parent.children || []).some((child) => child.label === 'v'))
      );
      if (
        ['VP', "V'", 'vP', "v'"].includes(current.label)
        && !containsVerbalHead(current)
        && !parentSuppliesHead
      ) {
        headless.push(`${fixtureName}:${current.id} (${current.label})`);
      }
      (current.children || []).forEach((child) => walk(child, current));
    };
    walk(root);
  });
  assert.deepEqual(headless, []);
});

test('every authored phrasal relation moment in the live lab names its trace witness', () => {
  const phrasalBlocks = orchard.rawCases.flatMap(card => cardRelations(card).map(relation => ({ card: card.title, ...relation })))
    .filter(({ relation, anchors }) => 'lowerCopy' in anchors
      && ['pronouncedCopy', 'higherCopy', 'landing'].some(role => role in anchors)
      && !(relation === 'Identity' && !('traceWitness' in anchors)));
  const missing = phrasalBlocks.filter(({ anchors }) => !('traceWitness' in anchors));
  assert.deepEqual(missing, [], 'every phrasal movement moment must author a traceWitness');
});

test('every completed fixture retains its indexed surface after expansion', () => {
  // Expanding a category-as-terminal must not drop or duplicate surface material:
  // complete trees use a gap-free sequence; intermediate subtrees keep their
  // original input addresses and need not begin at token zero.
  orchard.rawCases.forEach(({ data: root, title: fixtureName }) => {
    const tokens = [];
    const walk = (node) => {
      if (Number.isInteger(node.tokenIndex) && node.silent !== true && node.word) {
        tokens.push(node.tokenIndex);
      }
      (node.children || []).forEach(walk);
    };
    walk(root);
    if (tokens.length === 0) return;
    const sorted = [...tokens].sort((a, b) => a - b);
    assert.deepEqual(sorted, [...new Set(sorted)], `${fixtureName} has a duplicated token index`);
    sorted.forEach((value, index) => {
      assert.equal(value, index, `${fixtureName} token indices must be gap-free`);
    });
  });
});

test('every completed fixture pronounces each chain exactly once unless PF retains partial copies', () => {
  const completed = new Map(orchard.rawCases.map(card => [card.title, card.data]));
  const offenders = [];
  const licensedMultiplePronunciationFixtures = new Set([
    'Partial Copy Deletion',
    'Partial Copy Deletion (Resumptive D)'
  ]);

  completed.forEach((root, name) => {
    if (licensedMultiplePronunciationFixtures.has(name)) return;
    const families = new Map();
    const walk = (node_) => {
      const lineage = String(node_.lineageId || '').trim();
      if (lineage) families.set(lineage, [...(families.get(lineage) || []), node_]);
      (node_.children || []).forEach(walk);
    };
    walk(root);
    /*
     * An occurrence is pronounced when something under it is actually spoken.
     * A phrase whose terminals are all traces is not itself flagged silent in
     * this lab's convention — the traces carry that — so counting flags rather
     * than spoken material would call every trace-filled copy pronounced.
     */
    const speaks = (node_) => ((node_.children || []).length === 0
      ? node_.silent !== true && node_.label !== '∅'
      : (node_.children || []).some(speaks));
    /*
     * Only maximal occurrences count, and only when they say the same thing.
     * A lineage can legitimately tag a phrase and its own head, or link an affix
     * to the host it lowers onto — neither is two pronunciations of one phrase,
     * which is the thing that would be wrong.
     */
    const said = (node_) => ((node_.children || []).length === 0
      ? (speaks(node_) ? node_.word || node_.label : '')
      : (node_.children || []).map(said).filter(Boolean).join(' '));
    families.forEach((members, lineage) => {
      if (members.length < 2) return;
      const ids = new Set(members.map((member) => member.id));
      const contains = (node_, target) => (node_.children || [])
        .some((child) => child.id === target || contains(child, target));
      const maximal = members.filter((member) =>
        !members.some((other) => other !== member && contains(other, member.id) && ids.has(other.id)));
      const spoken = maximal.map(said).filter(Boolean);
      if (new Set(spoken).size < spoken.length) {
        offenders.push(`${name}:${lineage} pronounces ${JSON.stringify(spoken)}`);
      }
    });
  });
  assert.deepEqual(offenders, []);
});

test('explicit trace notation stays authored and silent', () => {
  const offenders = [];

  /*
   * Most movement traces are derived from silence and lineage. When a source
   * convention explicitly requires `t`, it must still be a silent leaf under a
   * real preterminal; the shared index remains renderer-derived.
   */
  trees.forEach((root, name) => {
    const walk = (node_, parent = null) => {
      const traceWord = typeof node_.word === 'string'
        && /^t([₀-₉\d]+|NP|VP|DP|v)?$/.test(node_.word);
      if (traceWord && (node_.silent !== true || String(node_.label || '').endsWith('P'))) {
        offenders.push(`${name}:${node_.id} has a pronounced or phrasal trace surface`);
      }
      const isTraceLeaf = (node_.children || []).length === 0
        && /^t([₀-₉\d]+|NP|VP|DP|v)?$/.test(String(node_.label || ''));
      // The bare category 'P' is the preposition preterminal, not a phrase.
      const parentIsPhrasal = Boolean(parent)
        && parent.label !== 'P'
        && parent.label.endsWith('P');
      if (isTraceLeaf && (!parent || parentIsPhrasal || node_.silent !== true)) {
        offenders.push(`${name}:${node_.id} is not a silent trace leaf under a preterminal`);
      }
      (node_.children || []).forEach((child) => walk(child, node_));
    };
    walk(root);
  });
  assert.deepEqual(offenders, []);
});
