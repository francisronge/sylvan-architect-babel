import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { dispatchRelationClaims } from '../replay/relations/tier2RelationDispatch.ts';
import { compileRelationRenderPlan } from '../replay/relations/renderPlanCompiler.ts';
import { visiblePlanFrameItems } from '../replay/relations/relationFrame.ts';
import { planItemRelationRefs, planItemDependencyNodeIds } from '../replay/relations/renderPlan.ts';
import { plaqueIdentity } from '../replay/relations/plaquePlacement.ts';
import { projectThetaGrid } from '../replay/relations/thetaGridComposition.ts';
import { prepareReplay } from '../replay/prepareReplay.ts';
import { checkMarkPersistence, stepMarks } from './helpers/replayStepInvariants.mjs';

const forest = [{ id: 'phrase', label: 'VP', children: [
  { id: 'predicate', label: 'V', word: 'gave' },
  { id: 'argument', label: 'DP', word: 'Mia' },
  { id: 'other', label: 'DP', word: 'books' }
] }];
const record = relation => ({ statement: 'Authored state', stageRecord: '', workspaceForest: forest, relations: [relation] });
const plan = relation => compileRelationRenderPlan([record(relation)]).frames[0].items;
const grid = relation => plan(relation).find(item => item.plaqueStyle === 'theta-grid');
const dispatch = relation => dispatchRelationClaims({ relation, currentForest: forest, stageIndex: 0, relationIndex: 0 });
const assignment = label => ({ relation: label, anchors: { predicate: 'predicate', recipient: 'argument' } });
const roles = relation => grid(relation)?.thetaRoles.map(({ nodeId, label }) => ({ nodeId, label }));

test('explicit typed theta assignment binds generic assigner and recipient without a global alias', () => {
  const base = { relation: 'theta-assignment', anchors: { assigner: 'predicate', recipient: 'argument' }, values: { role: 'Theme' } };
  for (const assigner of ['predicate', 'phrase']) {
    const relation = { ...base, anchors: { ...base.anchors, assigner } }, before = structuredClone(relation);
    assert.deepEqual(roles(relation), [{ nodeId: 'argument', label: 'Theme' }]);
    assert.deepEqual(grid(relation).anchorNodeIds, [assigner]);
    assert.deepEqual(relation, before);
  }
  for (const relation of [
    { ...base, relation: 'An unfamiliar assignment' }, { ...base, relation: 'possible theta-assignment' },
    { ...base, relation: 'no theta-assignment' }, { ...base, values: {} },
    { ...base, values: { role: ['Theme', 'Agent'] } }, { ...base, values: { prose: 'Theme' } },
    { ...base, anchors: { assigner: ['predicate', 'phrase'], recipient: 'argument' } },
    { ...base, anchors: { assigner: 'predicate', recipient: ['argument', 'other'] } },
    { ...base, anchors: { assigner: 'predicate', recipient: 'missing' } },
    { ...base, relation: 'ThetaAssignment', anchors: { assigner: 'predicate' } }
  ]) assert(!grid(relation), JSON.stringify(relation));
});

test('a complete thematic-role clause supplies the role, not the recipient endpoint name', () => {
  for (const [label, role] of [
    ['agent theta-role', 'agent'], ['theme theta-role and object government', 'theme'],
    ['object government; theme thematic-role assignment', 'theme'],
    ['recipient theta-role', 'recipient'], ['originator θ-role introduction', 'originator']
  ]) {
    const relation = assignment(label);
    const original = structuredClone(relation);
    assert.deepEqual(roles(relation), [{ nodeId: 'argument', label: role }], label);
    assert.deepEqual(relation, original);
    const claim = dispatch(relation).claims.find(claim => claim.tier === 2 && claim.facet.recipe.id === 'theta-grid');
    assert(claim, label);
    assert.deepEqual(claim.consumedEvidence.map(({ field, key }) => [field, key]).sort(), [
      ['anchors', 'predicate'], ['anchors', 'recipient']
    ]);
    assert.deepEqual(grid(relation).relationRef, { stageIndex: 0, relationIndex: 0, ...original });
  }
});

test('authored role values take precedence and keep arbitrary literal wording', () => {
  for (const values of [{ role: 'Recipient' }, { role: 'Unfamiliar interpretation' }, { recipient: 'Witness of the event' }]) {
    const relation = { ...assignment('agent theta-role'), values };
    assert.deepEqual(roles(relation), [{ nodeId: 'argument', label: Object.values(values)[0] }]);
    const claim = dispatch(relation).claims.find(claim => claim.tier === 2 && claim.facet.recipe.id === 'theta-grid');
    assert(claim.consumedEvidence.some(ref => ref.field === 'values' && ref.key === Object.keys(values)[0]));
  }
  for (const values of [{ role: [] }, { role: '' }, { recipient: [] }, { role: ['Agent', 'Theme'] }])
    assert(!grid({ ...assignment('agent theta-role'), values }), JSON.stringify(values));
});

test('ambiguous endpoint names do not become thematic-role labels', () => {
  for (const relation of [
    assignment('an unfamiliar relation'),
    assignment('argument structure'), assignment('newrole'),
    { relation: 'argument structure', anchors: { predicate: 'predicate', goal: 'argument' } },
    { relation: 'argument structure', anchors: { predicate: 'predicate', recipient: 'argument', goal: 'other' } }
  ]) {
    assert(!grid(relation), JSON.stringify(relation));
    assert(dispatch(relation).claims.some(claim => claim.tier === 3));
  }
  const predicative = assignment('predicative subject role');
  assert(!grid(predicative));
  assert(plan(predicative).some(item => item.linkStyle === 'predication'));
  assert.deepEqual(roles({ relation: 'argument structure', anchors: { predicate: 'predicate', agent: 'argument', theme: 'other' } }), [
    { nodeId: 'argument', label: 'agent' }, { nodeId: 'other', label: 'theme' }
  ]);
  assert.deepEqual(roles({ relation: 'argument structure', anchors: { predicate: 'predicate', agent: 'argument', recipient: 'other' } }), [
    { nodeId: 'argument', label: 'agent' }, { nodeId: 'other', label: 'recipient' }
  ]);
});

test('thematic label reading rejects denial, provisional claims, prose and competing role clauses', () => {
  for (const label of [
    'no agent theta-role', 'possible agent theta-role', 'agent theta-role is unassigned',
    'agent theta-role and theme theta-role', 'agent theta-role but no agent theta-role',
    'not theta-role', 'unassigned theta-role', 'discussion of agent theta-role',
    'agent theta-role is sometimes assigned'
  ]) assert(!grid(assignment(label)), label);
  for (const relation of [
    { ...assignment('agent theta-role'), anchors: { predicate: 'predicate', recipient: ['argument', 'other'] } },
    { ...assignment('agent theta-role'), anchors: { predicate: 'predicate', recipient: 'missing' } },
    { ...assignment('agent theta-role'), anchors: { predicate: 'predicate', recipient: 'argument', argument: 'other' } },
    { ...assignment('agent theta-role'), values: { outcome: 'failed' } }
  ]) assert(!grid(relation), JSON.stringify(relation));
});

test('different thematic role clauses do not share a drawing identity', () => {
  const stages = [record(assignment('agent theta-role')), record(assignment('theme theta-role'))];
  const frames = compileRelationRenderPlan(stages).frames;
  assert.deepEqual(frames.map(frame => frame.items.filter(item => item.plaqueStyle === 'theta-grid').map(item => item.thetaRoles[0].label)), [
    ['agent'], ['agent', 'theme']
  ]);
});

describe('Pairing labels and participants', () => {
  const leaf = (id, label = 'DP') => ({ id, label, word: id });
  const forest = [{ id: 'vp', label: 'VP', children: [leaf('subject'), { id: 'vbar', label: "V'", children: [leaf('v', 'V'),
    leaf('object'), leaf('pp', 'PP')] }] }];
  const plan = relation => {
    const original = structuredClone(relation);
    const result = compileRelationRenderPlan([{ statement: 'state', stageRecord: 'record', relations: [relation], workspaceForest: forest }]);
    assert.deepEqual(relation, original, 'recognition must not rewrite the authored record');
    return result.frames.at(-1).items;
  };
  const grid = relation => plan(relation).find(item => item.plaqueStyle === 'theta-grid');
  const rows = item => item?.thetaRoles?.map(({ nodeId, label }) => [nodeId, label]);

  test('an assigner with role labels listed under its argument field draws that grid', () => {
    // The same-name list pairs by the contract; it also makes the assigner the grid's predicate.
    // Every label must be a named thematic role.
    assert.deepEqual(rows(grid({ relation: 'UnregisteredAnalysis', anchors: { assigner: 'v', argument: ['object', 'pp'] },
      values: { argument: ['Theme', 'Location'] } })), [['object', 'Theme'], ['pp', 'Location']]);
    // An unequal list pairs nothing and stays neutral.
    assert.equal(grid({ relation: 'UnregisteredAnalysis', anchors: { assigner: 'v', argument: ['object', 'pp'] },
      values: { argument: ['Theme'] } }), undefined);
  });

  test('a stated role is the only role: helper anchors get none and field names never become roles', () => {
    const relation = 'Theta-role assignment';
    assert.deepEqual(rows(grid({ relation, anchors: { predicate: 'v', mediator: 'pp', argument: 'object' }, values: { role: 'thing awaited' } })),
      [['object', 'thing awaited']]);
    assert.deepEqual(rows(grid({ relation, anchors: { predicate: 'v', roleBearer: 'object' }, values: { role: 'goal' } })), [['object', 'goal']]);
    // Of a phrase and the argument inside it, the argument bears the role.
    const nested = [{ id: 'vp', label: 'V', children: [leaf('v', 'V'), { id: 'to-john', label: 'P', children: [leaf('to', 'P'), leaf('john', 'D')] }] }];
    const claim = { relation, anchors: { predicate: 'v', argumentPhrase: 'to-john', roleBearer: 'john' }, values: { role: 'goal' } };
    const items = compileRelationRenderPlan([{ statement: 'state', stageRecord: 'record', relations: [claim], workspaceForest: nested }]).frames[0].items;
    assert.deepEqual(rows(items.find(item => item.plaqueStyle === 'theta-grid')), [['john', 'goal']]);
    // Of the two ends of a chain, the lower one bears it.
    const occurrence = (id, extra) => ({ ...leaf(id), lineageId: 'book', ...extra });
    const moved = [{ id: 'tp', label: 'T', children: [occurrence('book'), { id: 'vp', label: 'V', children: [leaf('v', 'V'), occurrence('trace', { silent: true })] }] }];
    const chain = { relation, anchors: { predicate: 'v', chainHead: 'book', argumentPosition: 'trace' }, values: { role: 'Theme' } };
    const chainItems = compileRelationRenderPlan([{ statement: 'state', stageRecord: 'record', relations: [chain], workspaceForest: moved }]).frames[0].items;
    assert.deepEqual(rows(chainItems.find(item => item.plaqueStyle === 'theta-grid')), [['trace', 'Theme']]);
    // One role and two separate candidates stay neutral; without a stated role the field names are the roles.
    assert.equal(grid({ relation: 'theta assignment', anchors: { predicate: 'v', one: 'subject', other: 'object' }, values: { role: 'goal' } }), undefined);
    assert.deepEqual(rows(grid({ relation: 'theta assignment', anchors: { predicate: 'v', speaker: 'subject', content: 'object' } })),
      [['subject', 'Speaker'], ['object', 'Content']]);
  });

  test('a role-label list that names each argument field pairs each label with its field', () => {
    // The literals name the fields, so the pairing is by name rather than by position.
    for (const relation of ['UnregisteredAnalysis', 'theta assignment']) {
      assert.deepEqual(rows(grid({ relation, anchors: { predicate: 'v', agent: 'subject', theme: 'object' },
        values: { roles: ['Agent', 'Theme'] } })), [['subject', 'Agent'], ['object', 'Theme']]);
      assert.deepEqual(rows(grid({ relation, anchors: { predicate: 'v', agent: 'subject', theme: 'object' },
        values: { roles: ['Theme', 'Agent'] } })), [['subject', 'Agent'], ['object', 'Theme']]);
      // Open field names earn the same pairing when the list names them.
      assert.deepEqual(rows(grid({ relation, anchors: { predicate: 'v', speaker: 'subject', content: 'object' },
        values: { roles: ['Speaker', 'Content'] } })), [['subject', 'Speaker'], ['object', 'Content']]);
      assert.deepEqual(rows(grid({ relation, anchors: { predicate: 'v', theme: 'object', source: 'pp' },
        values: { roles: ['Theme', 'Source'] } })), [['object', 'Theme'], ['pp', 'Source']]);
    }
    // A list that names no field, or one field twice, pairs nothing.
    for (const roles of [['Agent', 'Patient'], ['Agent', 'Agent'], ['Agent']]) {
      assert.equal(grid({ relation: 'UnregisteredAnalysis', anchors: { predicate: 'v', agent: 'subject', theme: 'object' },
        values: { roles } }), undefined, roles.join());
    }
    // Without an explicit predicate the list names participants of nothing.
    assert.equal(grid({ relation: 'UnregisteredAnalysis', anchors: { head: 'v', speaker: 'subject', content: 'object' },
      values: { roles: ['Speaker', 'Content'] } }), undefined);
  });

  test('same-name labels do not move a grid off an explicitly named predicate', () => {
    // With an explicit predicate the assigner keeps its earlier reading; the labels change nothing.
    const relation = { relation: 'UnregisteredAnalysis', anchors: { argument: ['subject'], introducer: ['v'], predicate: ['pp'] },
      values: { argument: ['Agent'] } };
    const predicates = plan(relation).filter(item => item.familyId === 'theta.grid')
      .map(item => JSON.parse(item.replacementGroup).anchors.predicate);
    assert(predicates.length > 0);
    assert(predicates.every(ids => JSON.stringify(ids) === JSON.stringify(['pp'])), JSON.stringify(predicates));
  });

  test('a theta-marking claim names its assigner and recipient as a theta grid', () => {
    // Francis approved theta-marking as a theta relation name on 27 Oct 2026.
    for (const relation of ['theta-marking', 'external theta-marking', 'internal-theta-marking']) {
      for (const recipient of ['recipient', 'assignee']) {
        assert.deepEqual(rows(grid({ relation, anchors: { assigner: 'v', [recipient]: 'object' }, values: { role: 'Theme' } })),
          [['object', 'Theme']], `${relation} ${recipient}`);
      }
    }
    // The name alone does not supply a role, and other markings stay neutral.
    assert.equal(grid({ relation: 'theta-marking', anchors: { assigner: 'v', recipient: 'object' } }), undefined);
    assert.equal(grid({ relation: 'case marking', anchors: { assigner: 'v', recipient: 'object' }, values: { role: 'Theme' } }), undefined);
  });

  test('a same-name Case value is not a role label', () => {
    // On main this drew the Case path alone; the value must not also become a theta grid.
    const relation = { relation: 'UnregisteredAnalysis', anchors: { assigner: 'v', argument: 'object' }, values: { argument: 'accusative' } };
    assert.equal(grid(relation), undefined);
    assert.deepEqual(plan(relation).filter(item => item.kind === 'directed-path').map(item => [item.fromNodeId, item.toNodeId, item.label]),
      [['v', 'object', 'accusative']]);
    // A Case abbreviation, a mixed list and a value no thematic role names pair nothing as roles.
    for (const values of [{ argument: 'ACC' }, { argument: 'partitive' }]) {
      assert.equal(grid({ ...relation, values }), undefined, JSON.stringify(values));
    }
    assert.equal(grid({ relation: 'UnregisteredAnalysis', anchors: { assigner: 'v', argument: ['object', 'pp'] },
      values: { argument: ['Theme', 'accusative'] } }), undefined);
  });

  test('a field the role list and its own entry label differently stays neutral', () => {
    const relation = { relation: 'theta assignment', anchors: { predicate: 'v', agent: 'subject', theme: 'object' },
      values: { roles: ['Agent', 'Theme'], theme: 'Patient' } };
    assert(plan(relation).every(item => item.kind === 'fallback'));
    // Two labels that agree are one label.
    assert.deepEqual(rows(grid({ ...relation, values: { roles: ['Agent', 'Theme'], theme: 'Theme' } })),
      [['subject', 'Agent'], ['object', 'Theme']]);
  });

  test('a role list never gives the predicate a role, and must name the arguments exactly', () => {
    // On 50c09be a list naming the predicate drew a Tier-1 grid giving V the role "Predicate".
    for (const [anchors, roles] of [
      [{ predicate: 'v', agent: 'subject', content: 'object' }, ['Agent', 'Content', 'Predicate']],
      [{ predicate: 'v', agent: 'subject', theme: 'object' }, ['Agent', 'Theme', 'Predicate']],
      [{ assigner: 'v', agent: 'subject', theme: 'object' }, ['Agent', 'Theme', 'Assigner']],
      [{ predicate: 'v', agent: 'subject', theme: 'object', location: 'pp' }, ['Agent', 'Theme']]
    ]) {
      assert(plan({ relation: 'theta assignment', anchors, values: { roles } }).every(item => item.kind === 'fallback'), roles.join());
    }
    assert.deepEqual(rows(grid({ relation: 'theta assignment', anchors: { predicate: 'v', agent: 'subject', theme: 'object' },
      values: { roles: ['Agent', 'Theme'] } })), [['subject', 'Agent'], ['object', 'Theme']]);
  });

  test('a Case name, or any value that is not a named thematic role, in a theta slot stays neutral', () => {
    // On 50c09be "objective" drew as a theta role beside Agent, and theta-marking drew the role "accusative".
    const neutral = relation => plan(relation).every(item => item.kind === 'fallback');
    assert(neutral({ relation: 'X', anchors: { assigner: 'v', arguments: ['subject', 'object'] }, values: { arguments: ['Agent', 'objective'] } }));
    assert(neutral({ relation: 'UnregisteredAnalysis', anchors: { assigner: 'v', argument: ['object', 'pp'] }, values: { argument: ['Theme', 'Source'] } }));
    for (const role of ['accusative', 'NOM', 'objective', 'Source']) {
      assert(neutral({ relation: 'theta-marking', anchors: { assigner: 'v', recipient: 'object' }, values: { role } }), role);
    }
    // Main drew a Case name as the role of a typed Tier-2 theta claim; that is neutral too.
    for (const relation of ['matrix theta assignment', 'theta licensing']) {
      assert(neutral({ relation, anchors: { assigner: 'v', recipient: 'object' }, values: { role: 'accusative' } }), relation);
    }
    assert.deepEqual(rows(grid({ relation: 'theta-marking', anchors: { assigner: 'v', recipient: 'object' }, values: { role: 'Theme' } })),
      [['object', 'Theme']]);
  });
});

describe('Competing evidence', () => {
  const forest = [{ id: 'domain', label: 'vP', children: [
    { id: 'introducer', label: 'v' },
    { id: 'predicate', label: 'V', word: 'gave' },
    { id: 'agent', label: 'DP', word: 'Nora' },
    { id: 'theme', label: 'DP', word: 'the book' },
    { id: 'recipient', label: 'PP', word: 'to Mia' }
  ] }];
  const dispatch = (relation, currentForest = forest) => dispatchRelationClaims({ relation, currentForest, stageIndex: 0, relationIndex: 0 });
  const plan = relation => compileRelationRenderPlan([{ statement: '', stageRecord: '', workspaceForest: forest, relations: [relation] }]).frames[0].items;
  const grid = relation => plan(relation).find(item => item.plaqueStyle === 'theta-grid');
  const roles = relation => grid(relation)?.thetaRoles.map(({ nodeId, label }) => ({ nodeId, label }));
  const inventory = { relation: 'theta-role assignment', anchors: { predicate: 'predicate', agent: 'agent', theme: 'theme' } };
  const paired = { relation: 'Internal theta-role assignment', anchors: { predicate: 'predicate', recipient: 'recipient', theme: 'theme' },
    values: { recipientRole: 'Recipient', themeRole: 'Theme' } };

  test('complete named-role inventories retain the exact registered theta drawing', () => {
    const before = structuredClone(inventory);
    assert.deepEqual(roles(inventory), [{ nodeId: 'agent', label: 'Agent' }, { nodeId: 'theme', label: 'Theme' }]);
    assert(dispatch(inventory).claims.some(claim => claim.tier === 1 && claim.registryEntryId === 'theta.grid'));
    assert.deepEqual(inventory, before);
    assert.deepEqual(roles({ ...inventory, values: { interpretation: 'Nora gives the book' } }), roles(inventory));
  });

  test('interpretive grammatical-role values preserve an already complete named-role inventory', () => {
    const relation = { relation: 'thematic interpretation', anchors: { predicate: 'predicate', experiencer: 'agent', stimulus: 'theme' },
      values: { objectRole: 'experiencer', subjectRole: 'stimulus' } };
    assert.deepEqual(roles(relation), [{ nodeId: 'agent', label: 'experiencer' }, { nodeId: 'theme', label: 'stimulus' }]);
  });

  test('participant-specific role values outrank scalar assignment recovery and title modifiers', () => {
    for (const relation of [paired, { ...paired, relation: 'External thematic-role assignment' },
      { ...paired, relation: 'Unfamiliar theta-role assignment' }]) {
      const before = structuredClone(relation);
      assert.deepEqual(roles(relation), [{ nodeId: 'recipient', label: 'Recipient' }, { nodeId: 'theme', label: 'Theme' }]);
      assert.deepEqual(relation, before);
      const claims = dispatch(relation).claims.filter(claim => claim.tier < 3);
      assert.equal(claims.filter(claim => claim.facet?.recipe.id === 'theta-grid').length, 1);
    }
  });

  test('explicit named roles precede arbitrary title literals without changing authored wording', () => {
    for (const prefix of ['give', 'send', 'transfer', 'Unfamiliar']) {
      const relation = { ...inventory, relation: `${prefix} theta-role assignment`, anchors: { verb: 'predicate', agent: 'agent', theme: 'theme', recipient: 'recipient' } };
      const original = structuredClone(relation);
      assert.deepEqual(roles(relation), [{ nodeId: 'agent', label: 'agent' }, { nodeId: 'theme', label: 'theme' }, { nodeId: 'recipient', label: 'recipient' }]);
      assert.deepEqual(relation, original);
      assert.deepEqual(grid(relation).relationRef.anchors, relation.anchors);
    }
  });

  test('an explicit introducer owns assignment while its lexical predicate stays contextual', () => {
    for (const label of ['theta-role', 'external theta-role assignment']) {
      const relation = { relation: label, anchors: { introducer: 'introducer', predicate: 'predicate', argument: 'agent' }, values: { role: 'perceiver' } };
      assert.deepEqual(roles(relation), [{ nodeId: 'agent', label: 'perceiver' }]);
      assert.deepEqual(grid(relation).anchorNodeIds, ['introducer']);
      const claim = dispatch(relation).claims.find(claim => claim.facet?.recipe.id === 'theta-grid');
      assert.deepEqual(claim.consumedEvidence.map(({ field, key }) => [field, key]).sort(), [
        ['anchors', 'argument'], ['anchors', 'introducer'], ['values', 'role']
      ]);
      assert(dispatch(relation).claims.some(claim => claim.tier === 3), 'lexical context remains inspectable');
    }
  });

  test('qualified subject assignments keep their complete explicit role despite longer labels', () => {
    for (const label of ['embedded subject theta-role assignment', 'matrix subject theta-role assignment']) {
      const relation = { relation: label, anchors: { assigner: 'predicate', recipient: 'agent' }, values: { role: 'Agent' } };
      assert.deepEqual(roles(relation), [{ nodeId: 'agent', label: 'Agent' }]);
    }
  });

  test('a complete explicit role survives a separate predication qualification', () => {
    const relation = { relation: 'external theta-role assignment through predication',
      anchors: { argument: 'agent', lexicalPredicate: 'predicate', predicateProjection: 'domain' }, values: { role: 'Agent' } };
    assert.deepEqual(roles(relation), [{ nodeId: 'agent', label: 'Agent' }]);
  });

  const projectionForest = [{ id: 'clause', label: 'TP', children: [
    { id: 'subject', label: 'DP', word: 'Nora' },
    { id: 'modal', label: 'V', word: 'might' },
    { id: 'projection', label: 'VP', children: [
      { id: 'object', label: 'DP', word: 'the letter' },
      { id: 'bar', label: 'V′', children: [{ id: 'head', label: 'V', word: 'write' }] }
    ] }
  ] }];
  const projectionAssignment = { relation: 'External theta-role assignment by predication',
    anchors: { predicate: 'projection', lexicalPredicate: 'head', subject: 'subject' },
    values: { thetaRole: 'Agent', interpretation: 'The lexical predicate supplies the external role.' } };
  const projectionPlan = (relation = projectionAssignment, currentForest = projectionForest) => compileRelationRenderPlan([
    { statement: '', stageRecord: '', workspaceForest: currentForest, relations: [relation] }
  ]).frames[0].items;

  test('a predicate projection owns its assignment when its lexical head is uniquely corroborated', () => {
    for (const qualification of ['', ' by predication', ' through predication']) {
      for (const contextRole of ['verb', 'lexicalVerb', 'lexicalHead', 'lexicalPredicate']) {
        const relation = { ...projectionAssignment, relation: `External theta-role assignment${qualification}`,
          anchors: { predicate: 'projection', [contextRole]: 'head', subject: 'subject' } };
        const original = structuredClone(relation), items = projectionPlan(relation);
        const grid = items.find(item => item.plaqueStyle === 'theta-grid');
        assert.deepEqual(grid?.anchorNodeIds, ['projection']);
        assert.deepEqual(grid?.thetaRoles.map(({ nodeId, label }) => ({ nodeId, label })), [{ nodeId: 'subject', label: 'Agent' }]);
        assert(items.some(item => item.kind === 'fallback' && item.relationRef.anchors[contextRole] === 'head'), 'head context stays inspectable');
        assert.deepEqual(relation, original);
      }
      const assigned = projectionPlan({ ...projectionAssignment, relation: `External theta-role assignment${qualification}`,
        anchors: { assigner: 'head', predicate: 'projection', subject: 'subject' } });
      assert.deepEqual(assigned.find(item => item.plaqueStyle === 'theta-grid')?.anchorNodeIds, ['head'], 'the explicitly assigning head owns the grid');
    }
  });

  test('projection context cannot hide a competing predicate or an ambiguous head spine', () => {
    const alternatives = [
      { relation: { ...projectionAssignment, anchors: { ...projectionAssignment.anchors, lexicalPredicate: 'modal' } } },
      { relation: { ...projectionAssignment, anchors: { ...projectionAssignment.anchors, lexicalPredicate: 'bar' } } },
      { relation: { ...projectionAssignment, anchors: { ...projectionAssignment.anchors, lexicalPredicate: ['head', 'modal'] } } },
      { relation: { ...projectionAssignment, anchors: { ...projectionAssignment.anchors, verb: 'head' } } },
      { forest: [{ ...projectionForest[0], children: [...projectionForest[0].children, { id: 'head', label: 'V', word: 'read' }] }] },
      { forest: [{ ...projectionForest[0], children: projectionForest[0].children.map(node => node.id !== 'projection' ? node :
        { ...node, children: [...node.children, { id: 'secondHead', label: 'V', word: 'read' }] }) }] },
      { forest: [{ ...projectionForest[0], children: projectionForest[0].children.map(node => node.id !== 'projection' ? node :
        { ...node, children: [{ id: 'embedded', label: 'CP', children: node.children }] }) }] }
    ];
    for (const alternative of alternatives) assert(!projectionPlan(alternative.relation, alternative.forest)
      .some(item => item.plaqueStyle === 'theta-grid'), JSON.stringify(alternative));
  });

  test('projection corroboration preserves provisional, denied and malformed claims', () => {
    for (const prefix of ['no', 'pending', 'possible', 'unresolved', 'failed'])
      assert(!projectionPlan({ ...projectionAssignment, relation: `${prefix} ${projectionAssignment.relation}` })
        .some(item => item.plaqueStyle === 'theta-grid'), prefix);
    for (const status of ['pending', 'failed', ['licensed', 'failed']])
      assert(!projectionPlan({ ...projectionAssignment, values: { ...projectionAssignment.values, status } })
        .some(item => item.plaqueStyle === 'theta-grid'), JSON.stringify(status));
    assert(!projectionPlan({ ...projectionAssignment, relationContractFailure: { code: 'test-malformed' } })
      .some(item => item.plaqueStyle === 'theta-grid'));
  });

  test('inventory precedence preserves denial, provisional and competing-outcome boundaries', () => {
    for (const record of [inventory, paired, { ...inventory, relation: 'give theta-role assignment' }]) {
      for (const modifier of ['no', 'not', 'without', 'possible', 'potential', 'hypothetical', 'pending', 'unresolved', 'unestablished', 'failed', 'blocked', 'unlicensed'])
        assert(!grid({ ...record, relation: `${modifier} ${record.relation}` }), `${modifier} ${record.relation}`);
      for (const status of ['failed', 'pending', 'blocked', 'unknown', ['licensed', 'failed']])
        assert(!grid({ ...record, values: { ...record.values, status } }), JSON.stringify({ record, status }));
    }
    assert(!grid({ ...inventory, relation: 'agent theta-role and theme theta-role' }));
    assert(!grid({ ...inventory, relation: 'agent theta-role is sometimes assigned' }));
  });

  test('incomplete participant pairs and competing endpoints cannot acquire a theta grid', () => {
    for (const relation of [
      { ...paired, values: { recipientRole: 'Recipient' } },
      { ...paired, values: { ...paired.values, themeRole: '' } },
      { ...paired, values: { ...paired.values, themeRole: ['Theme', 'Patient'] } },
      { ...paired, values: { ...paired.values, theme_role: 'Patient' } },
      { ...paired, anchors: { ...paired.anchors, theme: 'missing' } },
      { ...paired, anchors: { ...paired.anchors, theme: 'recipient' } },
      { ...paired, anchors: { ...paired.anchors, theme: ['theme', 'agent'] } },
      { ...paired, anchors: { ...paired.anchors, verb: 'introducer' } },
      { ...inventory, anchors: { agent: 'agent', theme: 'theme' } },
      { ...inventory, anchors: { ...inventory.anchors, predicate: ['predicate', 'introducer'] } }
    ]) assert(!grid(relation), JSON.stringify(relation));
    const malformed = dispatch({ ...inventory, anchors: { ...inventory.anchors, predicate: 'missing' } });
    assert(!malformed.claims.some(claim => claim.tier < 3), 'incomplete exact Tier 1 remains neutral');
  });
});

describe('Theta grid composition', () => {
  const leaf = (id, word) => ({ id, label: 'X', word });
  const forest = [{ id: 'vp', label: 'VP', children: [leaf('agent', 'Mia'),
    { id: 'bar', label: "V'", children: [leaf('v', 'bought'), leaf('theme', 'books')] }] }];
  const theta = (arguments_, labels) => ({ relation: 'ThetaAssignment', anchors: { predicate: 'v', arguments: arguments_ }, values: { arguments: labels } });
  const early = theta(['theme'], ['Theme']);
  const late = theta(['agent', 'theme'], ['Agent', 'Theme']);
  const stage = (relations, workspaceForest = forest) => ({ statement: 'A stage', stageRecord: 'A record', relations, workspaceForest });
  const grids = items => items.filter(item => item.plaqueStyle === 'theta-grid');
  const refs = role => role.relationRefs.map(ref => [ref.stageIndex, ref.relationIndex]);

  test('a growing role grid retains row history, original stages and stable placement identity', () => {
    const stages = [stage([early]), stage([late])], original = structuredClone(stages);
    const plan = compileRelationRenderPlan(stages);
    assert.deepEqual(stages, original);
    const first = grids(plan.frames[0].items)[0], final = grids(plan.frames[1].items);
    assert.equal(final.length, 1);
    assert.equal(plaqueIdentity(first), plaqueIdentity(final[0]));
    assert.deepEqual(final[0].thetaRoles.map(row => [row.nodeId, row.label]), [['theme', 'Theme'], ['agent', 'Agent']]);
    assert.deepEqual(refs(final[0].thetaRoles[0]), [[0, 0], [1, 0]]);
    assert.deepEqual(refs(final[0].thetaRoles[1]), [[1, 0]]);
    assert.deepEqual(planItemRelationRefs(final[0]).map(ref => [ref.stageIndex, ref.relationIndex]), [[0, 0], [1, 0]]);
    const before = grids(visiblePlanFrameItems(plan, 1, new Set()))[0];
    assert.deepEqual(before.thetaRoles.map(row => row.label), ['Theme']);
    assert.deepEqual(planItemDependencyNodeIds(before).sort(), ['theme', 'v']);
    assert.equal(grids(visiblePlanFrameItems(plan, 1, new Set([0])))[0].thetaRoles.length, 2);
    assert.equal(first.thetaRoles.length, 1, 'later composition cannot mutate the previous stage');
  });

  test('same-stage rows follow exact played moments, including out-of-order replay', () => {
    const plan = compileRelationRenderPlan([stage([early, late])]);
    assert.equal(grids(visiblePlanFrameItems(plan, 0, new Set())).length, 0);
    assert.deepEqual(grids(visiblePlanFrameItems(plan, 0, new Set([0])))[0].thetaRoles.map(row => row.label), ['Theme']);
    const laterFirst = grids(visiblePlanFrameItems(plan, 0, new Set([1])))[0];
    assert.deepEqual(laterFirst.thetaRoles.map(row => row.label), ['Theme', 'Agent']);
    assert.deepEqual(refs(laterFirst.thetaRoles[0]), [[0, 1]]);
    assert.equal(grids(visiblePlanFrameItems(plan, 0, null))[0].thetaRoles.length, 2);
  });

  test('different predicates, conflicting roles, repeated recipients and historical claims stay separate', () => {
    for (const relation of [
      { ...late, anchors: { ...late.anchors, predicate: 'agent' } },
      theta(['agent', 'theme'], ['Agent', 'Goal']),
      theta(['agent', 'theme', 'theme'], ['Agent', 'Theme', 'Theme']),
      { ...late, priorAnchors: { predicate: 'v', argument: 'theme' } }
    ]) {
      const plan = compileRelationRenderPlan([stage([early]), stage([relation])]);
      assert.equal(grids(plan.frames[1].items).length, 2);
    }
  });

  test('a vanished recipient cannot leave its old row in a surviving later grid', () => {
    const next = [structuredClone(forest[0])];
    next[0].children[1].children.pop();
    const plan = compileRelationRenderPlan([stage([early, late]), stage([theta(['agent'], ['Agent'])], next)]);
    const final = grids(plan.frames[1].items);
    assert.equal(final.length, 1);
    assert.deepEqual(final[0].thetaRoles.map(row => row.nodeId), ['agent']);
  });

  test('row projection never modifies the complete reservation or changes role order', () => {
    const plan = compileRelationRenderPlan([stage([early, late])]);
    const full = grids(plan.frames[0].items)[0], original = structuredClone(full);
    projectThetaGrid(full, 0, new Set([0]));
    assert.deepEqual(full, original);
  });

  test('reusing a predicate ID for a different lineage cannot merge its assignments', () => {
    const changed = structuredClone(forest);
    changed[0].children[1].children[0].lineageId = 'different-predicate';
    const plan = compileRelationRenderPlan([stage([early]), stage([late], changed)]);
    assert.equal(grids(plan.frames[1].items).length, 2);
  });

  describe('Restated roles', () => {
    // A relative operator moves to Spec-CP; the next claim restates the verb's
    // inventory with the trace and names the earlier inventory in `priorAnchors`,
    // as GPT-6.1 Sol wrote it in sol-120-20261026 n3-78 a1 (separate argument
    // fields), n4-22 a1 (one argument list) and n4-40 a1 (one argument).
    const authoredStage = (workspaceForest, relations) => ({ statement: 'An authored state.', stageRecord: 'An authored account.', workspaceForest, relations });
    const vp = object => ({ id: 'vp', label: 'VP', children: [{ id: 'agent', label: 'DP', word: 'Mia' },
      { id: 'vbar', label: "V'", children: [{ id: 'v', label: 'V', word: 'read' }, object] }] });
    const op = { id: 'op', label: 'DP', lineageId: 'operator', silent: true };
    const trace = { id: 'trace', label: 'DP', lineageId: 'operator', silent: true };
    const movement = { relation: 'A-bar movement', anchors: { landing: 'op', sourceTrace: 'trace' }, priorAnchors: { source: 'op' } };
    const record = (original, restated) => ({ sentence: 'Mia read', derivationStages: [
      authoredStage([vp(op)], [original]),
      authoredStage([{ id: 'cp', label: 'CP', children: [op, { id: 'cbar', label: "C'", children: [{ id: 'c', label: 'C', silent: true }, vp(trace)] }] }],
        [movement, restated])] });

    const shapes = {
      'separate argument fields': record(
        { relation: 'theta-assignment', anchors: { predicate: 'v', agent: 'agent', theme: 'op' }, values: { agentRole: 'Agent', themeRole: 'Theme' } },
        { relation: 'theta-assignment', anchors: { predicate: 'v', agent: 'agent', theme: 'trace' },
          priorAnchors: { predicate: 'v', agent: 'agent', theme: 'op' }, values: { agentRole: 'Agent', themeRole: 'Theme' } }),
      'one argument list': record(
        { relation: 'theta-role assignment', anchors: { predicate: 'v', arguments: ['agent', 'op'] }, values: { arguments: ['Agent', 'Theme'] } },
        { relation: 'theta-role assignment', anchors: { predicate: 'v', arguments: ['agent', 'trace'] },
          priorAnchors: { predicate: 'v', arguments: ['agent', 'op'] }, values: { arguments: ['Agent', 'Theme'] } }),
      'one argument': record(
        { relation: 'theta assignment', anchors: { predicate: 'v', argument: 'op' }, values: { role: 'Theme' } },
        { relation: 'theta assignment', anchors: { predicate: 'v', argument: 'trace' },
          priorAnchors: { predicate: 'v', argument: 'op' }, values: { role: 'Theme' } })
    };

    const refs = item => planItemRelationRefs(item).map(ref => `${ref.stageIndex}:${ref.relationIndex}`);
    const isGrid = item => item.kind === 'node-plaque' && item.plaqueStyle === 'theta-grid';
    const isThetaMark = item => isGrid(item) || item.kind === 'node-badges' && item.badgeStyle === 'theta-role';
    /** The theta marks each step paints, as the renderer selects them. */
    const paintedThetaMarks = replay => {
      const played = new Map();
      return replay.playbackSteps.map(step => {
        const stage = step.replayFrameIndex;
        if (!played.has(stage)) played.set(stage, new Set());
        const identity = step.replayKind === 'relation' ? step.replayRelationIdentity : null;
        if (identity?.stageIndex === stage) played.get(stage).add(identity.relationIndex);
        return stepMarks(replay.relationRenderPlan, step, played.get(stage)).filter(mark => mark.painted && isThetaMark(mark.item)).map(mark => mark.item);
      });
    };

    for (const [shape, authored] of Object.entries(shapes)) {
      test(`a theta claim restating its earlier inventory replaces that grid at its moment (${shape})`, () => {
        const replay = prepareReplay({ ...structuredClone(authored), includePlayback: true });
        const steps = replay.playbackSteps, marks = paintedThetaMarks(replay);
        const restates = steps.findIndex(step => step.replayKind === 'relation'
          && step.replayRelationIdentity.stageIndex === 1 && step.replayRelationIdentity.relationIndex === 1);
        assert(restates > 0);
        // Before the restatement plays, the earlier grid stands; from its moment, only the restated grid.
        assert.deepEqual(marks[restates - 1].filter(isGrid).map(refs), [['0:0']]);
        for (const painted of marks.slice(restates)) {
          assert.deepEqual(painted.filter(isGrid).map(refs), [['1:1']]);
          assert(painted.every(item => !refs(item).includes('0:0')), 'the earlier grid\'s badges yield with it');
        }
        assert.deepEqual(marks.at(-1).find(isGrid).thetaRoles.map(role => role.nodeId).sort(),
          Object.values(authored.derivationStages[1].relations[1].anchors).flat().filter(id => id !== 'v').sort());
        assert(!replay.relationRenderPlan.frames[1].items.some(item => item.kind === 'fallback' && refs(item).includes('1:1')),
          'the prior block is the grid\'s own replacement evidence, not a neutral remainder');
        assert.deepEqual(checkMarkPersistence(replay, authored), []);

        // Control: the earlier grid and badges kept painting beside the restatement.
        const broken = { ...replay, relationRenderPlan: { ...replay.relationRenderPlan, frames: replay.relationRenderPlan.frames.map(frame => ({
          ...frame, items: frame.items.map(item => {
            if (!refs(item).includes('0:0')) return item;
            const { supersededAt: _supersededAt, ...kept } = item;
            return kept;
          }) })) } };
        assert(checkMarkPersistence(broken, authored).some(found => found.subtype === 'outlives-restatement'
          && found.frame === restates + 1 && found.subject.startsWith('node-plaque') && found.subject.endsWith(' 0:0')));
      });
    }

    test('an identical theta restatement without a prior state still shares the earlier grid', () => {
      const claim = shapes['one argument list'].derivationStages[0].relations[0];
      const authored = { sentence: 'Mia read', derivationStages: [authoredStage([vp(op)], [claim]),
        authoredStage([vp(op)], [{ relation: 'Context', anchors: { head: 'v' } }, structuredClone(claim)])] };
      const replay = prepareReplay({ ...structuredClone(authored), includePlayback: true });
      const grids = replay.relationRenderPlan.frames[1].items.filter(isGrid);
      assert.deepEqual(grids.map(refs), [['0:0', '1:1']]);
      assert.equal(grids[0].supersededAt, undefined);
      assert.deepEqual(checkMarkPersistence(replay, authored), []);
    });
  });
});
