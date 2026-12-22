import { lazy, type ComponentType } from 'react';

/** Part of the app itself did not arrive. React and the browser both keep the failure, so only a new page can load it. */
export class ViewLoadError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = 'ViewLoadError';
  }
}

const PAUSE_MS = 700;

/** React.lazy for a separately loaded view: tries a dropped download once more, then asks for a reload. */
export const lazyView = <Props>(load: () => Promise<{ default: ComponentType<Props> }>) => lazy(() => load()
  .catch(() => new Promise(resolve => { setTimeout(resolve, PAUSE_MS); }).then(load))
  .catch(error => { throw new ViewLoadError(error); }));
