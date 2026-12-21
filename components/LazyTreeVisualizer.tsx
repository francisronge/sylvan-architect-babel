import React, { useEffect, useState } from 'react';
import LoadingMark from './LoadingMark';
import { ViewFailure } from './ViewErrorBoundary';

// Replay construction, relation drawing and D3 are most of the app's code, and
// the first screen never shows a tree. App loads them as a separate chunk,
// starting right after its first render, so the first screen arrives sooner and
// the chunk is usually ready before an analysis is. Once loaded, the tree
// mounts synchronously, exactly as a static import would.
type AsyncTreeVisualizerModule = typeof import('./AsyncTreeVisualizer');
type AsyncTreeVisualizer = AsyncTreeVisualizerModule['default'];
type TreeVisualizerProps = React.ComponentProps<AsyncTreeVisualizer>;

let loaded: AsyncTreeVisualizerModule | null = null;
let loading: Promise<AsyncTreeVisualizerModule> | null = null;
let failedLoads = 0;

// Retrying a cached rejection must preserve the current analysis. Vite serves
// the source module directly in development. In built pages treeViewRetryPlugin
// adds the same suffix to Rollup's hashed URL before the import.
const loadTreeModule = (): Promise<AsyncTreeVisualizerModule> => {
  if (failedLoads) {
    const suffix = `?retry=${failedLoads}`;
    if (import.meta.env.DEV) {
      return import(/* @vite-ignore */ `./AsyncTreeVisualizer.tsx${suffix}`);
    }
    (import.meta as ImportMeta & { babelTreeRetry?: string }).babelTreeRetry = suffix;
  }
  return import('./AsyncTreeVisualizer');
};

export const preloadTreeVisualizer = (): Promise<AsyncTreeVisualizerModule> => {
  loading ??= loadTreeModule().then(
    module => (loaded = module),
    error => { failedLoads++; loading = null; throw error; }
  );
  return loading;
};

// Every consumer must use the module that succeeded. A static import in a
// second view would reuse the rejected URL even after Retry view recovered.
export function WithTreeRenderer({ children }: { children: (module: AsyncTreeVisualizerModule) => React.ReactNode }) {
  const [view, setView] = useState<{ module: AsyncTreeVisualizerModule | null; error?: unknown }>(() => ({ module: loaded }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (view.module) return;
    let current = true;
    preloadTreeVisualizer().then(
      module => { if (current) setView({ module }); },
      error => { if (current) setView({ module: null, error }); }
    );
    return () => { current = false; };
  }, [view.module, attempt]);
  if (view.module) return children(view.module);
  if (view.error) return <ViewFailure error={view.error} title="Could not load the tree view."
    onRetry={() => { setView({ module: null }); setAttempt(value => value + 1); }} />;
  // The status AsyncTreeVisualizer shows while it prepares, so loading the chunk
  // reads as the start of that same wait.
  return <div className="w-full h-full flex flex-col items-center justify-center gap-4 text-emerald-200">
    <div role="status" aria-label="Loading">
      <div className="babel-preparation-mark"><LoadingMark compact /></div>
    </div>
  </div>;
}

export default function LazyTreeVisualizer(props: TreeVisualizerProps) {
  return <WithTreeRenderer>{({ default: View }) => <View {...props} />}</WithTreeRenderer>;
}
