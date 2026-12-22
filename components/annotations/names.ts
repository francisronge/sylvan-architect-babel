import type { SyntaxNode } from '../../types.ts';

export function nodeWords(n:SyntaxNode):string {
  return n.word||n.children?.filter(c=>!c.silent).map(nodeWords).filter(Boolean).join(' ')||'';
}
export function nodeName(node:SyntaxNode):string {
  // A word can be a node of its own, labelled with itself.
  return [...new Set([node.label,nodeWords(node)].filter(Boolean))].join(' · ');
}
