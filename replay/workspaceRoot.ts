/** One canvas for a forest: several roots share a hidden layout root. Kept apart
 * from replayCanvas.ts so that the first screen loads no Replay construction. */
import type { SyntaxNode } from '../types.ts';
import { createReplayIdentityContext } from './displayIdentity.ts';

export const DERIVATION_WORKSPACE_ROOT_LABEL = '__DERIVATION_WORKSPACE__';

const DERIVATION_WORKSPACE_ROOT_ID = '__derivation_workspace_root__';

export const buildDerivationCanvasData = (forest: SyntaxNode[], identity = createReplayIdentityContext(forest)): SyntaxNode | null => {
  if (!Array.isArray(forest) || forest.length === 0)
    return null;
  const replayOrigin = { kind: 'workspace' } as const;
  return forest.length === 1 ? forest[0] : {
    id: identity.allocate(DERIVATION_WORKSPACE_ROOT_ID, replayOrigin),
    label: DERIVATION_WORKSPACE_ROOT_LABEL,
    replayOrigin,
    children: forest
  };
};
