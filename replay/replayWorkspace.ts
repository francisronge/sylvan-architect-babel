import type { DerivationStage, SyntaxNode } from '../types.ts';
import { normalizeSurfaceToken } from '../server/babelParser/surfaceTokens.js';
import { replayEffectiveSilence } from './syntaxForest.ts';
import type { PlaybackStep } from './types.ts';

/**
 * A construction step's derivational state, as the Replay panel writes it:
 * the workspace (every visible syntax object) and the lexical array (the
 * sentence's words no visible pronounced terminal accounts for yet).
 */
export interface ReplayWorkspace {
  /** Visible syntax objects, each pruned to its visible nodes. */
  objects: SyntaxNode[];
  /** The object holding the step's target, the one this step built or selected. */
  currentIndex: number;
  /** The node this step built or selected, marked in the bracketing. */
  targetId: string | null;
  /** Words still to be selected, in sentence order. */
  lexicalArray: string[];
}

/**
 * A visible node keeps its visible descendants; a hidden one passes them up.
 * Silence is inherited, as in pronunciation (a silent phrase silences
 * everything beneath it, drawn or not), so each kept node records its
 * effective silence.
 */
const pruneToVisible = (node: SyntaxNode, visible: ReadonlySet<string>, inheritedSilence = false): SyntaxNode[] => {
  const silent = replayEffectiveSilence(node, inheritedSilence);
  const children = (node.children ?? []).flatMap(child => pruneToVisible(child, visible, silent));
  if (!visible.has(String(node.id))) return children;
  const { children: _children, ...rest } = node;
  const kept: SyntaxNode = silent ? { ...rest, silent: true } : rest;
  return [children.length ? { ...kept, children } : kept];
};

const someNode = (node: SyntaxNode, test: (node: SyntaxNode) => boolean): boolean =>
  test(node) || (node.children ?? []).some(child => someNode(child, test));

/** What names one lexical item across stages, most exact first: its id, the lineage its copies share, its word. */
const identities = (node: SyntaxNode): string[] => [
  ...[node.id, ...(node.aliasIds ?? [])].filter(Boolean).map(id => `id ${id}`),
  ...(node.lineageId ? [`lineage ${node.lineageId}`] : []),
  ...(node.word ? [`word ${normalizeSurfaceToken(node.word)}`] : [])
];

/** A finished item's spelling: the sentence positions its groups give it, or its word alone. */
type Spelling = { tokens: readonly number[]; word?: string };

/**
 * What each lexical item ends up spelling, read from the final stage. An item
 * can be selected long before its spelling is decided: "eat" enters first and
 * only the finished verb spells "ate", and a wordless T enters first and only
 * the finished C-domain spells it "did". A wordless item takes a group's
 * positions only when no item with a word spells them. A name two spellings
 * share, as a repeated word does, tells them apart no longer and is dropped.
 */
const spelledInTheEnd = (finalStage: DerivationStage | undefined): Map<string, Spelling> => {
  const groups = finalStage?.realizations ?? [];
  const items: Array<{ node: SyntaxNode; tokens: readonly number[] }> = [];
  const walk = (node: SyntaxNode, inheritedSilence: boolean, inheritedTokens: readonly number[]) => {
    const silent = replayEffectiveSilence(node, inheritedSilence);
    const tokens = [...inheritedTokens, ...groups.filter(group => group.nodeIds.includes(String(node.id))).flatMap(group => group.tokenIndices)];
    if (!node.children?.length && !silent) items.push({ node, tokens });
    node.children?.forEach(child => walk(child, silent, tokens));
  };
  finalStage?.workspaceForest.forEach(root => walk(root, false, []));
  const worded = new Set(items.filter(({ node }) => node.word).flatMap(({ tokens }) => tokens));
  const spelled = new Map<string, Spelling>();
  const shared = new Set<string>();
  items.forEach(({ node, tokens: covering }) => {
    const tokens = node.word ? covering : covering.filter(token => !worded.has(token));
    if (!tokens.length && !node.word) return;
    const spelling = { tokens, word: node.word };
    identities(node).forEach(name => {
      const known = spelled.get(name);
      if (known && (known.tokens.join() !== tokens.join() || !tokens.length)) shared.add(name);
      spelled.set(name, spelling);
    });
  });
  shared.forEach(name => spelled.delete(name));
  return spelled;
};

export const buildReplayWorkspace = (
  step: PlaybackStep | null | undefined,
  inputTokens: readonly string[],
  finalStage?: DerivationStage
): ReplayWorkspace | null => {
  const canvas = step?.replayCanvasData;
  if (!step || step.replayKind !== 'micro' || !canvas) return null;
  const visible = new Set(step.replayVisibleNodeIds ?? []);
  const objects = pruneToVisible(canvas, visible);
  if (!objects.length) return null;
  const target = step.targetNodeId === undefined ? undefined : String(step.targetNodeId);
  const found = target === undefined ? -1 : objects.findIndex(object => someNode(object, node => String(node.id) === target));
  const currentIndex = found === -1 ? objects.length - 1 : found;

  // One walk over the whole canvas decides what is selected, carrying two
  // things down from every ancestor, drawn or not: silence (a silent phrase
  // silences its words) and realization groups (a group naming a node covers
  // every terminal beneath it, as in spell-out). A visible pronounced
  // terminal selects its word by token position (its own, or its category's
  // when Replay draws the word under it); a terminal a group covers selects
  // the group's positions once visible; an item the final stage spells through
  // a group selects that group's positions; any other is matched by text, its
  // own or the word the final stage gives it, to the first unselected sentence
  // word with the same text. A silent word selects nothing, but a head drawn
  // without a word yet, silent or not, selects the one the end gives it. Stage
  // trees carry no positions, and a word is visible at its source before it
  // moves, so matching by text counts it from its first appearance. The step's
  // own groups name its drawn nodes: Replay renames continued occurrences.
  const groups = step.replayRealizations ?? [];
  const groupsNaming = new Map<string, number[]>();
  groups.forEach((group, index) => group.nodeIds.forEach(id => {
    groupsNaming.set(String(id), [...(groupsNaming.get(String(id)) ?? []), index]);
  }));
  const laterSpelled = spelledInTheEnd(finalStage);
  const selected = new Set<number>();
  const unpositioned = new Set<Spelling>();
  const selectByIdentity = (node: SyntaxNode) => {
    const inSentence = Boolean(node.word) && inputTokens.some(token => normalizeSurfaceToken(token) === normalizeSurfaceToken(node.word));
    const later = identities(node).filter(name => !inSentence || !name.startsWith('word '))
      .map(name => laterSpelled.get(name)).find(spelling => spelling && (spelling.tokens.length || !inSentence));
    if (later?.tokens.length) later.tokens.forEach(token => selected.add(token));
    else if (later) unpositioned.add(later);
    else if (node.word) unpositioned.add({ tokens: [], word: String(node.word) });
  };
  const walk = (node: SyntaxNode, parent: SyntaxNode | undefined, inheritedSilence: boolean, inheritedGroups: number[]) => {
    const silent = replayEffectiveSilence(node, inheritedSilence);
    const covering = groupsNaming.has(String(node.id)) ? [...inheritedGroups, ...groupsNaming.get(String(node.id))!] : inheritedGroups;
    const children = node.children ?? [];
    if (!children.length && visible.has(String(node.id)) && !silent) {
      const position = Number.isInteger(node.tokenIndex) ? node.tokenIndex
        : parent?.children?.length === 1 && Number.isInteger(parent.tokenIndex) ? parent.tokenIndex : undefined;
      if (position !== undefined) selected.add(position as number);
      if (covering.length) covering.forEach(index => groups[index].tokenIndices.forEach(token => selected.add(token)));
      else if (position === undefined) selectByIdentity(node);
    } else if (visible.has(String(node.id)) && !node.word && !children.some(child => visible.has(String(child.id)))
      && children.every(child => child.replayOrigin?.kind === 'word')) selectByIdentity(node);
    children.forEach(child => walk(child, node, silent, covering));
  };
  walk(canvas, undefined, false, []);
  // Words compare as the parser compares surface tokens: caseless, without edge punctuation.
  unpositioned.forEach(({ word }) => {
    const index = inputTokens.findIndex((token, at) => !selected.has(at) && normalizeSurfaceToken(token) === normalizeSurfaceToken(word));
    if (index !== -1) selected.add(index);
  });
  // Punctuation is never a word to select; symbol words are, as the parser keeps them.
  const lexicalArray = inputTokens.filter((token, index) => normalizeSurfaceToken(token) !== '' && !selected.has(index));
  return { objects, currentIndex, targetId: target ?? null, lexicalArray };
};
