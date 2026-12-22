import type { LibraryExitGuard, LibraryVisit } from '../../hooks/useTreeBank';
import { WithTreeRenderer } from '../LazyTreeVisualizer';

export interface CopyProps {
  visit: LibraryVisit;
  index: number;
  step: number | null;
  paused?: boolean;
  exitGuard: LibraryExitGuard;
  onStep: (step: number) => void;
  onChange: (visit: LibraryVisit) => void;
}

export default function CopyReplay(props: CopyProps) {
  return <WithTreeRenderer>{({AnnotatedReplay}) => <AnnotatedReplay {...props}/>}</WithTreeRenderer>;
}
