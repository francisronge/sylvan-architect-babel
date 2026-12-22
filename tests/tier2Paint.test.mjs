import assert from 'node:assert/strict';
import test from 'node:test';
import { TIER2_FACET_RECIPES } from '../replay/relations/tier2FacetRecipes.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { planItemRelationRefs } from '../replay/relations/renderPlan.ts';
import { visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import { bindRelationPlanFrame } from '../replay/relations/geometryBinding.ts';
import { buildPublicFacetFixture } from './helpers/tier2PublicFixtures.mjs';
import { buildSpecimens, selectPaintedSpecimens, specimenFile } from './helpers/tier2ProductionSpecimens.mjs';
import { normalizeParseBundle } from '../server/babelParser/parseNormalization.js';
import { preparePfPlaqueTextLayout } from '../replay/relations/plaqueTextLayout.ts';

const asArray = value => Array.isArray(value) ? value : [value];
const withoutOccurrence = (forest, id) => forest
  .filter(node => node.id !== id)
  .map(node => ({ ...node, children: withoutOccurrence(node.children || [], id) }));
const point = id => ({ x: [...id].reduce((total, char) => total + char.codePointAt(0), 0), y: id.length * 31 });

test('every primary Tier-2 family retains unchanged witnesses and expires on each missing required current witness', () => {
  for (const recipe of TIER2_FACET_RECIPES.filter(recipe => recipe.kind === 'claim')) {
    const fixture = buildPublicFacetFixture(recipe);
    const authored = structuredClone(fixture.derivationStages);
    const current = fixture.derivationStages[fixture.relationStageIndex];
    for (const requirement of recipe.anchors.filter(anchor => !anchor.optional && anchor.source !== 'prior')) {
      const id = asArray(fixture.fixture.relation.anchors[requirement.role])[0];
      const stages = [...fixture.derivationStages,
        { statement: 'The current witnesses remain.', stageRecord: 'The claim has no new authored moment.',
          workspaceForest: current.workspaceForest, relations: [] },
        { statement: 'One current witness is absent.', stageRecord: 'The old drawing no longer has its exact required occurrence.',
          workspaceForest: withoutOccurrence(current.workspaceForest, id), relations: [] }];
      const plan = compileRelationRenderPlan(stages);
      const own = frame => frame.items.filter(item => item.tier2FacetId === recipe.id);
      const context = `${recipe.id}: ${requirement.role}`;
      assert(own(plan.frames[fixture.relationStageIndex]).length, `${context}: missing initial drawing`);
      assert(own(plan.frames.at(-2)).length, `${context}: unchanged witnesses lost their drawing`);
      assert.deepEqual(own(plan.frames.at(-1)), [], `${context}: drawing survived a missing exact witness`);
    }
    assert.deepEqual(fixture.derivationStages, authored, `${recipe.id}: compilation changed the authored states`);
  }
});

test('every accepted Tier-2 outcome survives public fixture lowering and retains its literal, anchors and owning moment', () => {
  for (const recipe of TIER2_FACET_RECIPES.filter(recipe => recipe.acceptedOutcomeConcepts.length)) {
    for (const outcome of recipe.acceptedOutcomeConcepts) {
      const fixture = buildPublicFacetFixture(recipe);
      const stageIndex = fixture.relationStageIndex;
      const relation = fixture.derivationStages[stageIndex].relations[0];
      relation.values = { ...relation.values, outcome };
      const authored = structuredClone(fixture.derivationStages);
      const plan = compileRelationRenderPlan(fixture.derivationStages);
      const items = plan.frames[stageIndex].items.filter(item => item.tier2FacetId === recipe.id);
      const context = `${recipe.id}: ${outcome}`;
      assert(items.length, `${context}: an accepted outcome suppressed the family`);
      for (const item of items) {
        assert(planItemRelationRefs(item).some(ref => ref.stageIndex === stageIndex && ref.relationIndex === 0
          && ref.values?.outcome === outcome), `${context}: original outcome or owner was lost`);
      }
      const ownedBefore = visiblePlanFrameItems(plan, stageIndex, new Set())
        .filter(item => item.tier2FacetId === recipe.id);
      assert.deepEqual(ownedBefore, [], `${context}: drawing appeared before the owning moment`);
      const visibleAtMoment = visiblePlanFrameItems(plan, stageIndex, new Set([0]), 0);
      assert(visibleAtMoment.some(item => item.tier2FacetId === recipe.id), `${context}: owning moment lost the drawing`);
      const bound = bindRelationPlanFrame(plan, stageIndex, point);
      assert.deepEqual(bound.failed, [], `${context}: lowering requires an unavailable endpoint`);
      assert(bound.primitives.some(primitive => items.includes(plan.frames[stageIndex].items[primitive.itemIndex])),
        `${context}: accepted outcome bound no production primitive`);
      assert.deepEqual(fixture.derivationStages, authored, `${context}: lowering changed the authored outcome`);
    }
  }
});

// The specimens as tests/browser/tier2ProductionRecipes.test.mjs serves them.
const served = () => buildSpecimens().map(specimen => ({ ...specimen, file: specimenFile(specimen) }));

test('the production Tier 2 spec paints every X-bar specimen, and X-bar covers every committed Minimalism specimen', () => {
  const specimens = served(), { painted, coveredByXbar } = selectPaintedSpecimens(specimens);
  assert.deepEqual(painted.map(specimen => specimen.id), specimens.filter(specimen => specimen.framework === 'xbar').map(specimen => specimen.id));
  assert.deepEqual(coveredByXbar, specimens.filter(specimen => specimen.framework === 'minimalism').map(specimen => specimen.id));
});

test('a Minimalism specimen that draws anything differently from X-bar is painted', () => {
  const pair = ['xbar', 'minimalism'].map(framework => ({
    id: framework, framework, recipe: 'identity.occurrences', variant: 'default',
    bundle: { analyses: [{ derivationStages: [{ statement: 'A claim.' }] }] }
  }));
  pair[1].bundle.analyses[0].derivationStages[0].statement = 'Changed.';
  const { painted, coveredByXbar } = selectPaintedSpecimens(pair);
  assert.deepEqual(painted, pair);
  assert.deepEqual(coveredByXbar, []);
});

const forest = [{ id: 'root', label: 'XP', children: [
  { id: 'underlying', label: 'V', word: 'go', children: [] },
  { id: 'surface', label: 'V', word: 'went', children: [] }
] }];
const record = relation => ({ derivationStages: [{ statement: 'The rule supplies the exponent.',
  stageRecord: 'The input and output of the realization rule are specified.',
  relations: [relation], workspaceForest: structuredClone(forest) }] });
const openRewrite = value => ({ relation: 'An authored realization mapping',
  anchors: { input: 'underlying', output: 'surface' }, values: { mapping: value } });
const compile = relation => {
  const authored = record(relation);
  const bundle = normalizeParseBundle(authored, 'xbar', 'go went', 'grok', true);
  return compileRelationRenderPlan(bundle.analyses[0].derivationStages).frames[0].items;
};
const layout = item => preparePfPlaqueTextLayout(item.rows.map((row, rowIndex) => ({
  ...row, kind: item.realizationRowKinds[rowIndex], rowIndex, isFinal: rowIndex === item.rows.length - 1
})));
const native = (input, output) => compile({ relation: 'VocabularyInsertion',
  anchors: { terminal: 'surface' }, values: { input, output } })[0];

test('a public open rewrite paints the same input, arrow and output columns as native insertion', () => {
  for (const arrow of ['->', '→']) {
    const relation = openRewrite(`  go ${arrow} went  `);
    const before = structuredClone(relation);
    const plate = compile(relation).find(item => item.tier2FacetId === 'pf.rewrite');
    assert.deepEqual(plate.rows, [{ label: 'go', value: 'went' }]);
    assert.deepEqual(plate.realizationRowKinds, ['rewrite']);
    assert.deepEqual(plate.anchorNodeIds, ['surface']);
    const paint = layout(plate);
    assert.deepEqual(paint.rows[0].parts.map(part => part.kind), ['input', 'arrow', 'output']);
    assert.deepEqual(paint, layout(native('go', 'went')));
    assert.deepEqual(relation, before);
  }
});

test('rewrite columns retain symbolic, complex and zero-valued authored literals', () => {
  for (const [input, output] of [['T[past, plural]', '-en'], ['√READ + T', 'read'], ['D', '∅']]) {
    const plate = compile(openRewrite(`${input} → ${output}`)).find(item => item.tier2FacetId === 'pf.rewrite');
    assert.deepEqual(plate.rows, [{ label: input, value: output }]);
    assert.deepEqual(layout(plate), layout(native(input, output)));
  }
});

test('explicit original columns and their optional corroborating row paint one native rewrite', () => {
  for (const mapping of [undefined, 'go -> went', 'go → went']) {
    const values = { input: 'go', output: 'went', ...(mapping ? { mapping } : {}) };
    for (const fields of [values, Object.fromEntries(Object.entries(values).reverse())]) {
      const relation = { relation: 'An explicit realization mapping',
        anchors: { input: 'underlying', output: 'surface' }, values: fields };
      const before = structuredClone(relation);
      const items = compile(relation);
      const plaques = items.filter(item => item.kind === 'node-plaque');
      assert.equal(plaques.length, 1);
      assert.equal(plaques[0].tier2FacetId, 'pf.rewrite');
      assert.deepEqual(layout(plaques[0]), layout(native('go', 'went')));
      assert.equal(items.some(item => item.kind === 'fallback'), false);
      assert.deepEqual(relation, before);
    }
  }
});

test('ambiguous or incomplete rewrite rows remain exact neutral evidence without an invented arrow', () => {
  for (const value of ['go ->', '-> went', 'go -> went -> gone', 'go → went -> gone',
    'go -> went\n', 'go\n-> went', 'go => went', 'go ⇄ went', 'go --> went',
    'go ->> went', 'go <-> went', 'go ⇄ move -> went', 'a descriptive literal']) {
    const items = compile(openRewrite(value));
    assert.equal(items.some(item => item.tier2FacetId === 'pf.rewrite'), false, value);
    assert.equal(items.some(item => item.plaqueStyle === 'realization'), false, value);
    const fallback = items.find(item => item.kind === 'fallback');
    assert.deepEqual(fallback?.relationRef.values, { mapping: value }, value);
  }
});

test('rewrite rows keep authored order and unrelated PF rows remain literal', () => {
  const values = ['go -> went', 'D → ∅'];
  const plate = compile(openRewrite(values)).find(item => item.tier2FacetId === 'pf.rewrite');
  assert.deepEqual(plate.rows, [{ label: 'go', value: 'went' }, { label: 'D', value: '∅' }]);
  assert.deepEqual(plate.realizationRowKinds, ['rewrite', 'rewrite']);
  const literal = compile({ relation: 'An authored surface realization', anchors: { output: 'surface' },
    values: { 'PF rows': 'go -> went' } }).find(item => item.tier2FacetId === 'pf.structured');
  assert.deepEqual(literal.rows, [{ label: 'PF rows', value: 'go -> went' }]);
  assert.deepEqual(literal.realizationRowKinds, ['literal']);
  assert.deepEqual(layout(literal).rows[0].parts.map(part => part.kind), ['literal']);
});

test('valid mapping items paint in authored order while an uninterpretable sibling stays neutral', () => {
  const value = ['go -> went', 'unchanged descriptive row', 'D → ∅'];
  const items = compile(openRewrite(value));
  const plaques = items.filter(item => item.tier2FacetId === 'pf.rewrite');
  assert.equal(plaques.length, 1);
  assert.deepEqual(plaques[0].rows, [{ label: 'go', value: 'went' }, { label: 'D', value: '∅' }]);
  assert.deepEqual(plaques[0].realizationRowKinds, ['rewrite', 'rewrite']);
  const fallback = items.find(item => item.kind === 'fallback');
  assert.deepEqual([fallback?.relationRef.values?.mapping].flat(), [value[1]]);
});
