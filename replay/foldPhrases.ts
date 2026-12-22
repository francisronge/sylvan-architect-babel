/** The derivation a reader sees once they fold phrases into triangles. A folded
 * phrase is drawn from its label and its words alone, so Replay compiles it as
 * one lexical item. The saved analysis underneath never changes. */
import { collectPronouncedLeaves } from '../server/babelParser/nodePronunciation.js';
import type { Annotation } from '../services/annotations.ts';
import type { DerivationStage, SyntaxNode } from '../types.ts';

type Inside = ReadonlyMap<string, string>;

const leavesOf = (node: SyntaxNode): SyntaxNode[] => node.children?.length ? node.children.flatMap(leavesOf) : [node];

export const relationKey = (stage: number, relation: number) => stage + ':' + relation;

function foldStage(stage: DerivationStage, ids: ReadonlySet<string>, uttered: Map<string, string>, sentence: string, tokens?: string[]) {
  const inside = new Map<string, string>();
  const joint = /\s/.test(sentence.trim()) ? ' ' : '';
  const spelling = new Map(stage.realizations?.flatMap(group => group.nodeIds.map(id => [id, group] as const)));
  function wordsOf(leaves: SyntaxNode[]) {
    const spelled = new Set<unknown>();
    return leaves.flatMap(leaf => {
      const group = spelling.get(leaf.id);
      const text = group && tokens && group.tokenIndices.map(i => tokens[i]).filter(Boolean).join(joint);
      // Several terminals can share one spelling, such as "ate" for V and v.
      if (text) return spelled.has(group) ? [] : (spelled.add(group), [text]);
      return leaf.word?.trim() ? [leaf.word.trim()] : [];
    }).join(joint);
  }
  function fold(node: SyntaxNode): SyntaxNode {
    if (!node.children?.length) return node;
    if (!ids.has(node.id)) return { ...node, children: node.children.map(fold) };
    const spoken = wordsOf(collectPronouncedLeaves(node) as SyntaxNode[]);
    // The place a phrase moved from keeps the words it had there.
    const word = spoken || uttered.get(node.id) || (node.lineageId && uttered.get(node.lineageId)) || wordsOf(leavesOf(node));
    if (!word) return node;
    if (spoken) for (const key of [node.id, node.lineageId]) if (key) uttered.set(key, spoken);
    const { children: _children, surfaceSpan: _span, tokenIndex: _index, ...rest } = node;
    const enclose = (child: SyntaxNode) => {
      for (const id of [child.id, ...(child.aliasIds ?? [])]) inside.set(id, node.id);
      child.children?.forEach(enclose);
    };
    node.children.forEach(enclose);
    return { ...rest, word, folded: true, ...(spoken ? {} : { silent: true }) };
  }
  return { forest: stage.workspaceForest.map(fold), inside };
}

/** A triangle that begins the finished sentence carries its capital. */
function capitalize(forests: SyntaxNode[][], sentence: string) {
  const first = forests.at(-1)?.flatMap(root => collectPronouncedLeaves(root) as SyntaxNode[])[0];
  const initial = /\p{L}/u.exec(sentence)?.[0] ?? '';
  if (!first?.folded || !first.word || first.word[0].toLowerCase() !== initial.toLowerCase()) return;
  const id = first.id;
  const visit = (node: SyntaxNode) => {
    if (node.id === id && node.folded && !node.silent) node.word = initial + node.word!.slice(initial.length);
    node.children?.forEach(visit);
  };
  forests.forEach(forest => forest.forEach(visit));
}

/** A participant inside a triangle is shown at the triangle. */
function fromOutside(anchors: Record<string, string | string[]>, inside: Inside) {
  return Object.fromEntries(Object.entries(anchors).map(([role, ids]) => {
    const moved = [...new Set([ids].flat().map(id => inside.get(id) ?? id))];
    return [role, Array.isArray(ids) ? moved : moved[0]];
  }));
}

/** The analysis as its reader's copy shows it: phrases folded, relations hidden. */
export function shownDerivation(analysis: { derivationStages?: DerivationStage[]; annotation?: Annotation }, sentence: string, tokens?: string[]) {
  const { annotation, derivationStages = [] } = analysis;
  const { stages, hidden } = annotation?.folded?.length
    ? foldPhrases(derivationStages, annotation.folded, sentence, tokens) : { stages: derivationStages, hidden: [] };
  const quiet = [...hidden, ...annotation?.hiddenRelations?.map(({ stage, relation }) => relationKey(stage, relation)) ?? []];
  return { derivationStages: stages, placements: annotation?.placements, ...(quiet.length ? { quiet } : {}) };
}

export function foldPhrases(stages: DerivationStage[], folded: readonly string[], sentence: string, tokens?: string[]) {
  const ids = new Set(folded);
  const hidden: string[] = [];
  const uttered = new Map<string, string>();
  const folds = stages.map(stage => foldStage(stage, ids, uttered, sentence, tokens));
  capitalize(folds.map(fold => fold.forest), sentence);
  const shown = stages.map((stage, i): DerivationStage => {
    const { forest, inside } = folds[i];
    if (!inside.size && !folds[i - 1]?.inside.size) return stage;
    const relations = stage.relations.map((claim, j) => {
      const anchors = fromOutside(claim.anchors, inside);
      const before = Object.values(claim.anchors).flat(), after = new Set(Object.values(anchors).flat());
      // Everything this relation says is about the inside of one triangle.
      if (after.size === 1 && before.some(id => inside.has(id)) && !before.some(id => id === [...after][0])) {
        hidden.push(relationKey(i, j));
        return { relation: claim.relation, anchors: {} };
      }
      const prior = claim.priorAnchors && fromOutside(claim.priorAnchors, folds[i - 1]?.inside ?? inside);
      return { ...claim, anchors, ...(prior ? { priorAnchors: prior } : {}) };
    });
    const groups = new Map<string, { nodeIds: string[]; tokenIndices: number[] }>();
    for (const { nodeIds, tokenIndices } of stage.realizations ?? []) {
      const owners = [...new Set(nodeIds.map(id => inside.get(id) ?? id))];
      const key = owners.join(' ');
      groups.set(key, { nodeIds: owners, tokenIndices: [...new Set([...groups.get(key)?.tokenIndices ?? [], ...tokenIndices])].sort((a, b) => a - b) });
    }
    return { ...stage, workspaceForest: forest, relations, ...(stage.realizations ? { realizations: [...groups.values()] } : {}) };
  });
  return { stages: shown, hidden };
}
