import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { dispatchStageRelations, dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import fs from 'node:fs';

const node = (id, children = []) => ({ id, label: 'X', children });
const forest = [node('root', [node('left', [node('a'), node('b')]), node('right', [node('c'), node('d')])])];
const stage = (relation, workspaceForest = forest) => ({ statement: 'State', stageRecord: 'Authored explanation', workspaceForest, relations: [relation] });
const facets = s => dispatchStageRelations([s])[0][0].facets;

test('one predicate combines independently paired argument fields in the same relation moment', () => {
  const f = [node('root', [node('a'), node('b'), node('c'), node('d')])];
  for (const name of ['Open thematic claim', 'ThetaAssignment']) {
    for (const reverse of [false, true]) {
      const relation = { relation: name,
        anchors: { predicate: 'a', externalArgument: 'b', internalArguments: ['c', 'd'] },
        values: { externalArgument: 'Actor', internalArguments: ['Theme', 'selected location'] } };
      if (reverse) for (const field of ['anchors', 'values']) relation[field] = Object.fromEntries(Object.entries(relation[field]).reverse());
      const s = stage(relation, f), original = structuredClone(s);
      const result = dispatchStageRelations([s])[0][0];
      assert(result.claims.some(claim => claim.tier === (name === 'ThetaAssignment' ? 1 : 2)));
      const grids = compileRelationRenderPlan([s]).frames[0].items.filter(item => item.plaqueStyle === 'theta-grid');
      assert.equal(grids.length, 1);
      assert.deepEqual(grids[0].anchorNodeIds, ['a']);
      assert.deepEqual(grids[0].thetaRoles.map(({ nodeId, label }) => [nodeId, label]).sort(),
        [['b', 'Actor'], ['c', 'Theme'], ['d', 'selected location']]);
      assert.equal(result.evidenceCoverage.fields.some(field => field.unrecoveredItemIndices.length), false);
      assert.equal(prepareReplay({ sentence: '', derivationStages: [s], includePlayback: true }).playbackSteps
        .filter(step => step.replayKind === 'relation').length, 1);
      assert.deepEqual(s, original);
    }
  }
});

test('competing argument aliases and incomplete same-name literals do not become a joint inventory', () => {
  const base = { anchors: { predicate: 'a', externalArgument: 'b', internalArgument: 'd' },
    values: { externalArgument: 'Actor', internalArgument: 'Theme' } };
  for (const relation of [
    { ...base, values: { externalArgument: 'Actor' } },
    { ...base, values: { roles: ['Actor', 'Theme'] } },
    { ...base, values: { ...base.values, internalArgument: ['Theme', 'Goal'] } },
    { ...base, values: { ...base.values, internalArgument: '' } },
    { ...base, anchors: { ...base.anchors, internalArgument: 'b' } },
    { ...base, anchors: { ...base.anchors, internalArgument: 'missing' } },
    { anchors: { predicate: 'a', externalArgument: 'b', external_argument: 'd' },
      values: { externalArgument: 'Actor', external_argument: 'Theme' } },
    { ...base, anchors: { ...base.anchors, predicate: ['a', 'c'] } }
  ]) for (const name of ['Open thematic claim', 'ThetaAssignment']) {
    const s = stage({ ...relation, relation: name }), result = dispatchStageRelations([s])[0][0];
    assert.equal(result.primaryClaim.tier, 3, JSON.stringify(s.relations));
    assert.equal(result.facets.some(facet => facet.recipe.id === 'theta-grid'), false);
    assert.equal(compileRelationRenderPlan([s]).frames[0].items.some(item => item.plaqueStyle === 'theta-grid'), false);
  }
});

test('explicit paired compound assignments keep both owners and one simultaneous relation moment', () => {
  for (const [source, target, literals, kind] of [
    ['predicates', 'arguments', ['Agent', 'Theme'], 'theta-grid'],
    ['thetaAssigners', 'thetaBearers', ['Agent', 'Theme'], 'theta-grid'],
    ['governors', 'caseBearers', ['objective', 'objective'], 'feature.dependency'],
    ['licensers', 'caseRecipients', ['nominative', 'nominative'], 'feature.dependency']
  ]) for (const reverse of [false, true]) {
    const order = xs => reverse ? [...xs].reverse() : xs;
    const relation = { relation: 'An open joint claim', anchors: { [source]: order(['a', 'c']), [target]: order(['b', 'd']) },
      values: { [target]: order(literals) } };
    const s = stage(relation), original = structuredClone(s), claims = facets(s);
    assert.deepEqual(claims.map(f => f.recipe.id), [kind, kind]);
    assert.equal(new Set(claims.map(f => f.facetIdentity)).size, 2);
    for (const [i, claim] of claims.entries()) {
      assert.deepEqual(claim.evaluation.consumedEvidence.find(ref => ref.key === source).itemIndices, [i]);
      assert.deepEqual(claim.evaluation.consumedEvidence.find(ref => ref.field === 'values').itemIndices, [i]);
    }
    const plan = compileRelationRenderPlan([s]);
    const marks = plan.frames[0].items.filter(item => kind === 'theta-grid' ? item.plaqueStyle === 'theta-grid' : item.pathStyle === 'case-assignment');
    assert.equal(marks.length, 2);
    const replay = prepareReplay({ sentence: '', derivationStages: [s], includePlayback: true }).playbackSteps;
    assert.equal(replay.filter(step => step.replayKind === 'relation').length, 1);
    assert.deepEqual(s, original);
  }
});

test('equal lengths, collective structure, crossed order and unpaired values cannot create assignments', () => {
  const relation = { relation: 'An open joint claim', anchors: { predicates: ['a', 'c'], arguments: ['b', 'd'] }, values: { arguments: ['Agent', 'Theme'] } };
  for (const s of [
    stage(relation, [node('root', ['a', 'b', 'c', 'd'].map(id => node(id)))]),
    stage({ ...relation, anchors: { ...relation.anchors, arguments: ['d', 'b'] } }),
    stage({ ...relation, anchors: { sources: ['a', 'c'], participants: ['b', 'd'] }, values: { participants: ['Agent', 'Theme'] } }),
    stage({ ...relation, values: { roles: ['Agent', 'Theme'] } }),
    stage({ ...relation, values: { arguments: ['Agent'] } }),
    stage({ ...relation, values: { ...relation.values, status: 'unknown' } }),
    stage({ ...relation, values: { ...relation.values, outcome: 'failed' } }),
    stage({ ...relation, relation: 'ThetaAssignment' })
  ]) assert.equal(facets(s).filter(f => f.evidence).length, 0);
});

test('structural grouping is independent of script, category names and phrase order', () => {
  for (const ids of [['動詞甲', '項甲', '動詞乙', '項乙'], ['فعل١', 'اسم١', 'فعل٢', 'اسم٢'], ['a', 'b', 'c', 'd']]) {
    const [a, b, c, d] = ids;
    const f = [node('root', [node('first', [node(b), node(a)]), node('second', [node(d), node(c)])])];
    const claims = facets(stage({ relation: '自由な名前', anchors: { theta_assigners: [a, c], 'theta bearers': [b, d] },
      values: { 'theta bearers': ['任意役割', 'دور'] } }, f));
    assert.equal(claims.length, 2);
    assert.deepEqual(claims.map(c => c.evidence.values['role.label'][0]), ['任意役割', 'دور']);
  }
});

test('Case nominals and agreement controllers need explicit supporting values and a distinct licenser', () => {
  for (const source of ['licenser', 'licensor', 'governor']) {
    const s = stage({ relation: 'Open claim', anchors: { [source]: 'a', nominal: 'b', caseExponent: 'c' }, values: { case: 'accusative' } });
    const result = dispatchStageRelations([s])[0][0];
    assert.deepEqual(result.facets.map(f => f.recipe.id), ['feature.dependency']);
    assert.deepEqual(result.evidenceCoverage.fields.find(f => f.key === 'caseExponent').unrecoveredItemIndices, [0]);
    assert.equal(facets(stage({ ...s.relations[0], values: {} })).length, 0);
  }
  const relation = { relation: 'Open agreement', anchors: { agreementController: 'b', finiteHead: 'a' },
    values: { person: 'third', number: 'singular', gender: 'feminine' } };
  const result = facets(stage(relation));
  assert.deepEqual(result.map(f => f.recipe.id), ['feature.dependency']);
  assert.equal(result[0].evaluation.consumedEvidence.filter(ref => ref.field === 'values').length, 3);
  assert.equal(facets(stage({ ...relation, anchors: { subject: 'b', head: 'a' } })).length, 0);
  assert.equal(facets(stage({ ...relation, values: {} })).length, 0);
  for (const values of [
    { ...relation.values, features: 'plural' },
    { person: ['first', 'third'], number: 'singular' },
    { person: 'third', Person: 'first' }
  ]) assert.equal(facets(stage({ ...relation, values })).length, 0, 'competing bundles or dimensions remain ambiguous');
});

test('registered theta accepts the same proven multiple assignments as an open name', () => {
  for (const name of ['ThetaAssignment', 'Theta-role assignment']) {
    const relation = { relation: name, anchors: { thetaAssigners: ['a', 'c'], thetaBearers: ['b', 'd'] },
      values: { thetaBearers: ['Agent', 'Theme'] } };
    const s = stage(relation), original = structuredClone(s);
    const result = dispatchStageRelations([s])[0][0];
    assert.equal(result.primaryClaim.tier, 1);
    assert.equal(result.facets.length, 0, 'the registered reader owns the complete claim');
    const grids = compileRelationRenderPlan([s]).frames[0].items.filter(item => item.plaqueStyle === 'theta-grid');
    assert.deepEqual(grids.map(grid => [grid.anchorNodeIds, grid.thetaRoles.map(role => [role.nodeId, role.label])]),
      [[['a'], [['b', 'Agent']]], [['c'], [['d', 'Theme']]]]);
    assert.equal(new Set(grids.map(grid => grid.tier2ClaimIdentity)).size, 2);
    assert.equal(prepareReplay({ sentence: '', derivationStages: [s], includePlayback: true }).playbackSteps
      .filter(step => step.replayKind === 'relation').length, 1);
    assert.deepEqual(s, original);
    for (const invalid of [
      stage({ ...relation, values: { thetaBearers: ['Agent'] } }),
      stage({ ...relation, anchors: { ...relation.anchors, thetaBearers: ['d', 'b'] } }),
      stage({ ...relation, values: { ...relation.values, outcome: 'failed' } }),
      stage(relation, [node('root', ['a', 'b', 'c', 'd'].map(id => node(id)))]),
      stage(relation, [node('root', [node('a'), node('b')])])
    ]) {
      const rejected = dispatchStageRelations([invalid])[0][0];
      assert.equal(rejected.primaryClaim.tier, 3);
      assert.equal(rejected.facets.length, 0, 'an incomplete registered claim is not rescued through Tier 2');
    }
  }
});

describe('Nominal Case', () => {
  const fixture = JSON.parse(fs.readFileSync(new URL('../fixtures/replay-regressions/german-paired-case.json', import.meta.url)));
  const paths = stage => compileRelationRenderPlan([stage]).frames[0].items.filter(item => item.pathStyle === 'case-assignment');
  const shape = items => items.map(({ fromNodeId, toNodeId, label, outcome }) => ({ fromNodeId, toNodeId, label, outcome }));

  const forest = [node('root', [node('first', [node('a'), node('b')]), node('second', [node('c'), node('d')])])];
  const stage = relation => ({ statement: '', stageRecord: '', workspaceForest: forest, relations: [relation] });

  for (const example of fixture.examples) {
    test(`saved ${example.model}: both finite heads license their exact declared subjects in one moment`, () => {
      const original = structuredClone(example.stage);
      const relation = example.stage.relations[example.relationIndex];
      const sources = relation.anchors.licensers ?? relation.anchors.governors;
      const scoped = { ...example.stage, relations: [relation] };
      assert.deepEqual(shape(paths(scoped)), sources.map((source, index) => ({
        fromNodeId: source, toNodeId: relation.anchors.subjects[index], label: 'nominative', outcome: undefined
      })));
      const explicit = structuredClone(scoped);
      explicit.relations[0].anchors.caseRecipients = explicit.relations[0].anchors.subjects;
      delete explicit.relations[0].anchors.subjects;
      if (explicit.relations[0].values.subjects) {
        explicit.relations[0].values.caseRecipients = explicit.relations[0].values.subjects;
        delete explicit.relations[0].values.subjects;
      }
      assert.deepEqual(shape(paths(scoped)), shape(paths(explicit)), 'uses the existing compound-assignment drawing and pairing');
      const result = dispatchStageRelations([scoped])[0][0];
      assert.equal(result.facets.filter(facet => facet.recipe.id === 'feature.dependency').length, 2);
      const steps = prepareReplay({ sentence: example.sentence, derivationStages: [scoped], includePlayback: true }).playbackSteps;
      assert.equal(steps.filter(step => step.replayKind === 'relation').length, 1);
      assert.deepEqual(example.stage, original);
    });
  }

  test('declared nominal roles normalize plurals while preserving exact value-field pairing', () => {
    for (const role of ['subject', 'subjects', 'object', 'objects', 'nominal', 'nominals']) {
      for (const sourceRole of ['governors', 'licensers']) {
        const relation = { relation: 'Finite Case licensing', anchors: { [sourceRole]: ['a', 'c'], [role]: ['b', 'd'] },
          values: { [role]: ['An authored Case', 'Another authored Case'] } };
        const expected = [{ fromNodeId: 'a', toNodeId: 'b', label: 'An authored Case', outcome: undefined },
          { fromNodeId: 'c', toNodeId: 'd', label: 'Another authored Case', outcome: undefined }];
        assert.deepEqual(shape(paths(stage(relation))), expected, `${sourceRole}/${role}`);
        const reversed = structuredClone(relation);
        reversed.anchors[sourceRole].reverse(); reversed.anchors[role].reverse(); reversed.values[role].reverse();
        assert.deepEqual(shape(paths(stage(reversed))), [...expected].reverse());
      }
    }
  });

  test('nominal Case lists still require independent unambiguous structural pairing', () => {
    const relation = { relation: 'Finite Case licensing', anchors: { governors: ['a', 'c'], subjects: ['b', 'd'] },
      values: { subjects: ['nominative', 'nominative'] } };
    const cases = [
      { ...stage(relation), workspaceForest: [node('root', ['a', 'b', 'c', 'd'].map(id => node(id)))] },
      { ...stage(relation), workspaceForest: [node('root', [node('first', [node('a'), node('d')]), node('second', [node('c'), node('b')])])] },
      stage({ ...relation, anchors: { ...relation.anchors, subjects: ['d', 'b'] } }),
      stage({ ...relation, anchors: { ...relation.anchors, subjects: ['b', 'missing'] } }),
      stage({ ...relation, anchors: { ...relation.anchors, subjects: ['b', 'b'] } }),
      stage({ ...relation, values: {} }),
      stage({ ...relation, values: { subject: ['nominative', 'nominative'] } }),
      stage({ ...relation, values: { subjects: ['nominative'] } }),
      stage({ ...relation, anchors: { ...relation.anchors, unknownNominals: relation.anchors.subjects, subjects: [] } }),
      stage({ ...relation, relation: 'Case Assignment' })
    ];
    for (const candidate of cases) assert.equal(paths(candidate).length, 0, JSON.stringify(candidate));
  });

  test('a governor and nominal properties do not assert Case licensing', () => {
    const anchors = { governors: ['a', 'c'], subjects: ['b', 'd'] };
    for (const source of ['governors', 'licensers']) for (const relation of ['Property sharing', 'Head government', 'Nominal licensing']) {
      assert.equal(paths(stage({ relation, anchors: { [source]: ['a', 'c'], subjects: ['b', 'd'] },
        values: { subjects: ['red', 'blue'] } })).length, 0, `${source}/${relation}`);
    }
    for (const relation of ['Property sharing', 'Head government', 'Nominal licensing', 'Nominative comparison']) {
      for (const subjects of [['red', 'blue'], ['nominative', 'nominative']]) {
        assert.equal(paths(stage({ relation, anchors, values: { subjects } })).length, 0, relation);
      }
    }
    for (const relation of ['Finite nominative licensing', 'Possible nominative licensing', 'Nominative licensing if successful']) {
      assert.equal(paths(stage({ relation, anchors, values: { subjects: ['red', 'blue'] } })).length, 0);
    }
    for (const relation of ['Possible nominative licensing', 'Nominative licensing if successful', 'Expected Case licensing']) {
      assert.equal(paths(stage({ relation, anchors, values: { subjects: ['nominative', 'nominative'] } })).length, 0);
    }
  });

  test('negative and unresolved Case outcomes never become successful licensing', () => {
    const relation = { relation: 'Finite Case licensing', anchors: { governors: ['a', 'c'], subjects: ['b', 'd'] },
      values: { subjects: ['nominative', 'nominative'] } };
    for (const status of ['failed', 'blocked', 'unlicensed']) {
      const marks = paths(stage({ ...relation, values: { ...relation.values, status } }));
      assert.equal(marks.length, 2);
      assert(marks.every(mark => mark.outcome === 'blocked'));
    }
    for (const status of ['pending', 'unknown', 'not established']) {
      assert.equal(paths(stage({ ...relation, values: { ...relation.values, status } })).length, 0);
    }
    for (const value of ['unassigned', 'not yet licensed', 'unvalued']) {
      assert.equal(paths(stage({ ...relation, values: { subjects: [value, value] } })).length, 0);
    }
  });
});

describe('Contextual Case assignments', () => {
  const forest = [{ id: 'clause', label: 'IP', children: [
    { id: 'subject', label: 'DP', word: 'Mia' },
    { id: 'ibar', label: 'I′', children: [
      { id: 'inflection', label: 'I⁰', silent: true },
      { id: 'vp', label: 'VP', children: [
        { id: 'verb', label: 'V', word: 'read', lineageId: 'verb-chain' },
        { id: 'object', label: 'NP', word: 'books' }
      ] }
    ] },
    { id: 'kp', label: 'KP', children: [
      { id: 'case', label: 'K⁰ [ergative]' }, { id: 'nominal', label: 'NP', word: 'Sam' }
    ] },
    { id: 'localizer-phrase', label: 'LP', children: [
      { id: 'ground', label: 'NP', word: 'table' }, { id: 'localizer', label: 'L⁰ [postpositional localizer]' }
    ] },
    { id: 'lower-vp', label: 'VP', children: [
      { id: 'governing', label: 'V trace', silent: true, lineageId: 'verb-chain' },
      { id: 'theme', label: 'NP[singular, total object]', word: 'book' }
    ] }
  ] }];
  const plan = (relation, currentForest = forest) => compileRelationRenderPlan([
    { statement: '', stageRecord: '', workspaceForest: currentForest, relations: [relation] }
  ]).frames[0].items;
  const paths = (relation, currentForest = forest) => plan(relation, currentForest).filter(item => item.pathStyle === 'case-assignment');
  const dispatch = relation => dispatchRelationClaims({ relation, currentForest: forest, stageIndex: 0, relationIndex: 0 });

  test('a complete Case claim corroborates finite, Case, and selecting heads without changing authored records', () => {
    const cases = [
      [{ relation: 'nominative Case licensing', anchors: { finiteHead: 'inflection', licensedSubject: 'subject' }, values: { case: 'nominative' } }, 'inflection', 'subject', 'nominative'],
      [{ relation: 'nominative Case licensing', anchors: { inflection: 'inflection', subject: 'subject' } }, 'inflection', 'subject', 'nominative'],
      [{ relation: 'inherent-Case-assignment', anchors: { caseHead: 'case', nominal: 'nominal' }, values: { case: 'ergative' } }, 'case', 'nominal', 'ergative'],
      [{ relation: 'lexically selected Case', anchors: { selector: 'verb', recipient: 'object' }, values: { case: 'dative' } }, 'verb', 'object', 'dative'],
      [{ relation: 'ground_and_inherent_case_licensing', anchors: { localizer: 'localizer', ground: 'ground' }, values: { thetaRole: 'Ground', case: 'inherent oblique' } }, 'localizer', 'ground', 'inherent oblique']
    ];
    for (const [relation, from, to, literal] of cases) {
      const before = structuredClone(relation), items = plan(relation), assignment = paths(relation);
      assert.equal(assignment.length, 1, JSON.stringify(relation));
      assert.deepEqual([assignment[0].fromNodeId, assignment[0].toNodeId, assignment[0].label], [from, to, literal]);
      assert.deepEqual(assignment[0].relationRef, { stageIndex: 0, relationIndex: 0, ...before });
      assert.deepEqual(relation, before);
      assert(!items.some(item => item.kind === 'node-plaque' && item.rows?.some(row => row.value === literal)), 'no duplicate property plaque');
      const caseField = dispatch(relation).evidenceCoverage.fields.find(field => field.field === 'values' && field.key === 'case');
      if (caseField) assert.deepEqual(caseField.unrecoveredItemIndices, []);
    }
  });

  test('the explicit governing slot owns Case while its other chain occurrence keeps its own identity drawing', () => {
    const relation = { relation: 'Structural object Case licensing through the verbal chain',
      anchors: { governingPosition: 'governing', object: 'theme', chainHead: 'verb' },
      values: { case: 'total-object accusative, realized by singular -n' } };
    assert.deepEqual(paths(relation).map(path => [path.fromNodeId, path.toNodeId]), [['governing', 'theme']]);
    const result = dispatch(relation);
    assert(result.facets.some(facet => facet.recipe.id === 'identity.occurrences'));
    assert(result.facets.some(facet => facet.recipe.id === 'feature.dependency'));
    const changed = structuredClone(forest);
    changed[0].children[1].children[1].children[0].lineageId = 'another-chain';
    assert.deepEqual(paths(relation, changed), [], 'an unrelated head cannot be discarded as chain context');
  });

  test('one explicitly compound role and Case assignment retains both independent drawings', () => {
    const relation = { relation: 'matrix theme-role and case assignment', anchors: { verb: 'verb', theme: 'object' },
      values: { case: 'accusative', role: 'theme' } };
    const items = plan(relation);
    assert(items.some(item => item.plaqueStyle === 'theta-grid'));
    assert.deepEqual(paths(relation).map(path => [path.fromNodeId, path.toNodeId]), [['verb', 'object']]);
    assert(dispatch(relation).evidenceCoverage.fields.every(field => !field.unrecoveredItemIndices.length));
    for (const alternate of ['matrix theme-role', 'argument licensing', 'theme-role and Case properties'])
      assert.deepEqual(paths({ ...relation, relation: alternate }), [], alternate);
  });

  test('properties, contextual heads, and unrelated category labels do not supply a Case assignment', () => {
    const base = { relation: 'Case licensing', anchors: { inflection: 'inflection', subject: 'subject' }, values: { case: 'nominative' } };
    for (const relation of [
      { ...base, relation: 'Case properties' },
      { ...base, relation: 'Case marking' },
      { ...base, relation: 'subject agreement' },
      { ...base, anchors: { head: 'inflection', subject: 'subject' } },
      { ...base, anchors: { inflection: 'verb', subject: 'subject' } },
      { ...base, anchors: { finiteHead: 'vp', subject: 'subject' } },
      { ...base, anchors: { caseHead: 'inflection', nominal: 'nominal' } },
      { ...base, anchors: { marker: 'case', nominal: 'nominal' } },
      { ...base, anchors: { localizer: 'verb', ground: 'ground' }, values: { case: 'oblique', thetaRole: 'Ground' } },
      { ...base, anchors: { selector: 'verb', recipient: 'object' } },
      { ...base, anchors: { inflection: 'inflection', subject: 'verb' } }
    ]) assert.deepEqual(paths(relation), [], JSON.stringify(relation));
  });

  test('competing sources, unresolved occurrences, and incomplete literal pairings remain neutral', () => {
    const base = { relation: 'nominative Case licensing', anchors: { inflection: 'inflection', subject: 'subject' }, values: { case: 'nominative' } };
    for (const relation of [
      { ...base, anchors: { ...base.anchors, finiteHead: 'case' } },
      { ...base, anchors: { ...base.anchors, transitiveHead: 'verb' } },
      { ...base, anchors: { ...base.anchors, object: 'object' } },
      { ...base, anchors: { inflection: ['inflection', 'case'], subject: 'subject' } },
      { ...base, anchors: { inflection: 'missing', subject: 'subject' } },
      { ...base, anchors: { inflection: 'inflection', subject: 'missing' } },
      { ...base, values: { case: ['nominative', 'accusative'] } },
      { ...base, values: { case: '' } },
      { ...base, values: { case: 'nominative', abstractCase: 'accusative' } }
    ]) assert.deepEqual(paths(relation), [], JSON.stringify(relation));
    assert.deepEqual(paths(base, [...forest, { id: 'inflection', label: 'I' }]), [], 'duplicate exact source');
    assert.deepEqual(paths(base, [...forest, { id: 'subject', label: 'DP' }]), [], 'duplicate exact recipient');
    assert.deepEqual(paths(base, [{ id: 'inflection', label: 'I' }, { id: 'subject', label: 'DP' }]), [], 'separate workspaces');
  });

  test('nonasserted Case claims and competing outcomes cannot become successful assignments', () => {
    const base = { relation: 'nominative Case licensing', anchors: { inflection: 'inflection', subject: 'subject' }, values: { case: 'nominative' } };
    for (const relation of ['no nominative Case licensing', 'failed nominative Case licensing', 'possible Case licensing',
      'Case licensing is pending', 'Case licensing if the head is finite', 'Case licensing; Case licensing is blocked'])
      assert.deepEqual(paths({ ...base, relation }), [], relation);
    for (const status of ['failed', 'pending', 'unlicensed', 'undetermined'])
      assert.deepEqual(paths({ ...base, values: { ...base.values, status } }), [], status);
    assert.deepEqual(paths({ ...base, relation: 'Case Assignment' }), [], 'a malformed exact signature cannot be repaired by Tier 2');
  });

  test('an explicitly directed source keeps precedence over contextual assignment recovery', () => {
    const relation = { relation: 'Case licensing', anchors: { caseAssigner: 'verb', inflection: 'inflection', subject: 'subject' }, values: { case: 'accusative' } };
    assert.deepEqual(paths(relation).map(path => [path.fromNodeId, path.toNodeId]), [['verb', 'subject']]);
  });

  test('explicit government with a typed Case binds its unique nominal dependent', () => {
    for (const literal of ['accusative', 'opaque value']) {
      const relation = { relation: `government and ${literal} Case`, anchors: { governor: 'verb', dependent: 'object' }, values: { case: literal } };
      const original = structuredClone(relation);
      assert.deepEqual(paths(relation).map(path => [path.fromNodeId, path.toNodeId, path.label]), [['verb', 'object', literal]]);
      assert.deepEqual(relation, original);
    }
    const base = { relation: 'government and accusative Case', anchors: { governor: 'verb', dependent: 'object' }, values: { case: 'accusative' } };
    for (const relation of [
      { ...base, relation: 'accusative Case' },
      { ...base, relation: 'government' },
      { ...base, relation: 'government and Case properties' },
      { ...base, relation: 'government and nominative Case' },
      { ...base, relation: 'possible government and accusative Case' },
      { ...base, values: {} },
      { ...base, values: { case: ['accusative', 'nominative'] } },
      { ...base, anchors: { governor: 'vp', dependent: 'object' } },
      { ...base, anchors: { governor: 'verb', dependent: 'inflection' } },
      { ...base, anchors: { governor: 'missing', dependent: 'object' } },
      { ...base, anchors: { governor: 'verb', dependent: 'missing' } },
      { ...base, anchors: { governor: 'verb', dependent: ['object', 'nominal'] } },
      { ...base, anchors: { ...base.anchors, finiteHead: 'inflection' } },
      { ...base, relation: 'Case Assignment' }
    ]) assert.deepEqual(paths(relation), [], JSON.stringify(relation));
    assert.deepEqual(paths({ ...base, anchors: { ...base.anchors, object: 'theme' } }).map(path => path.toNodeId), ['theme'],
      'an independently recognized Case recipient takes precedence over the contextual dependent');
    assert.deepEqual(paths(base, [{ id: 'verb', label: 'V' }, { id: 'object', label: 'NP' }]), [], 'separate workspaces');
  });

  test('an assignment label naming its independently typed Case identifies a governor and nominal dependent', () => {
    for (const [label, literal] of [
      ['structural accusative licensing', 'accusative'],
      ['accusative assignment', 'accusative'],
      ['embedded abstract unfamiliar value valuation', 'unfamiliar value'],
      ['structural opaque (a+b) licensing', 'opaque (a+b)']
    ]) {
      const relation = { relation: label, anchors: { governor: 'verb', dependent: 'object' }, values: { case: literal } };
      const original = structuredClone(relation);
      assert.deepEqual(paths(relation).map(path => [path.fromNodeId, path.toNodeId, path.label]), [['verb', 'object', literal]]);
      assert(dispatch(relation).facets.some(facet => facet.recipe.id === 'feature.dependency'));
      assert(dispatch(relation).evidenceCoverage.fields.every(field => !field.unrecoveredItemIndices.length));
      assert.deepEqual(relation, original);
    }
  });

  test('a Case name without a complete matching assignment does not turn contextual endpoints into a dependency', () => {
    const base = { relation: 'structural accusative licensing', anchors: { governor: 'verb', dependent: 'object' }, values: { case: 'accusative' } };
    for (const relation of [
      ...['structural nominative licensing', 'structural accusative properties', 'structural accusative marking',
        'structural accusative', 'government', 'a note about structural accusative licensing',
        'no structural accusative licensing', 'possible structural accusative licensing',
        'structural accusative licensing is pending', 'structural accusative licensing if finite',
        'structural accusative licensing; accusative licensing is blocked',
        'structural accusative licensing and pending Case assignment'].map(relation => ({ ...base, relation })),
      { ...base, values: {} },
      { ...base, values: { case: ['accusative', 'nominative'] } },
      { ...base, values: { case: 'accusative', abstractCase: 'accusative' } },
      { ...base, values: { case: 'accusative', status: 'pending' } },
      { ...base, relation: 'Case Assignment' }
    ]) assert.deepEqual(paths(relation), [], JSON.stringify(relation));
  });

  test('typed Case assignment labels still require unique, compatible current participants', () => {
    const base = { relation: 'structural accusative licensing', anchors: { governor: 'verb', dependent: 'object' }, values: { case: 'accusative' } };
    for (const anchors of [
      { governor: 'vp', dependent: 'object' },
      { governor: 'verb', dependent: 'inflection' },
      { governor: 'missing', dependent: 'object' },
      { governor: 'verb', dependent: 'missing' },
      { governor: ['verb', 'inflection'], dependent: 'object' },
      { governor: 'verb', dependent: ['object', 'nominal'] },
      { governor: 'verb', dependent: 'object', finiteHead: 'inflection' }
    ]) assert.deepEqual(paths({ ...base, anchors }), [], JSON.stringify(anchors));
    assert.deepEqual(paths(base, [...forest, { id: 'verb', label: 'V' }]), [], 'duplicate exact source');
    assert.deepEqual(paths(base, [...forest, { id: 'object', label: 'DP' }]), [], 'duplicate exact recipient');
    assert.deepEqual(paths(base, [{ id: 'verb', label: 'V' }, { id: 'object', label: 'DP' }]), [], 'separate workspaces');
    assert.deepEqual(paths({ ...base, anchors: { governor: 'verb', dependent: 'object' } }, [
      { id: 'verb', label: 'V', children: [{ id: 'object', label: 'DP' }] }
    ]), [], 'an ancestor and descendant do not establish the governor/dependent pair');
    assert.deepEqual(paths({ ...base, anchors: { ...base.anchors, nominal: 'nominal' } }).map(path => path.toNodeId), ['nominal'],
      'an independently recognized recipient keeps precedence over a contextual dependent');
    assert.deepEqual(paths({ ...base, anchors: { ...base.anchors, governingHead: 'inflection' } }).map(path => path.fromNodeId), ['inflection'],
      'an independently recognized source keeps precedence over a contextual governor');
  });
});
