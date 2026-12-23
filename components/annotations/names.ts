import type { SyntaxNode } from '../../types.ts';

function nodeWords(n:SyntaxNode):string {
  return n.word||n.children?.filter(c=>!c.silent).map(nodeWords).filter(Boolean).join(' ')||'';
}
/** Nothing under it is pronounced here: a lower copy, or a head without a sound. */
export const unspoken=(node:SyntaxNode):boolean=>!!node.silent||!!node.children?.length&&node.children.every(unspoken);
export function nodeName(node:SyntaxNode):string {
  // A word can be a node of its own, labelled with itself.
  return [...new Set([node.label,nodeWords(node)].filter(Boolean))].join(' · ');
}
