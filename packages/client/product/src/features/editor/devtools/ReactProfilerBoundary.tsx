import { Profiler, type ProfilerOnRenderCallback, type ReactNode } from 'react';
import { publishReactProfilerCommit } from './tabs/performance/reactProfilerBus';

export type ReactProfilerBoundaryId =
  | 'product'
  | 'route'
  | 'dashboard'
  | 'editor'
  | 'sidebar'
  | 'layers'
  | 'agent-timeline'
  | 'agent-composer'
  | 'inspector'
  | 'inspector-transform'
  | 'inspector-fill'
  | 'inspector-stroke'
  | 'inspector-corners'
  | 'inspector-effects'
  | 'inspector-appearance'
  | 'inspector-behavior'
  | 'canvas'
  | 'toolbar'
  | 'toolbar-tools'
  | 'toolbar-actions';

interface ReactProfilerBoundaryProps {
  id: ReactProfilerBoundaryId;
  children: ReactNode;
}

// Keep this callback at module scope: React invokes it after a commit, and it
// must only normalize and publish the fixed public Profiler payload.
const onRender: ProfilerOnRenderCallback = (
  boundaryId,
  phase,
  actualDurationMs,
  baseDurationMs,
  startTimeMs,
  commitTimeMs,
) => {
  publishReactProfilerCommit({
    kind: 'react-commit',
    timestampMs: commitTimeMs,
    boundaryId,
    phase,
    actualDurationMs,
    baseDurationMs,
    startTimeMs,
    commitTimeMs,
  });
};

/**
 * Development-only instrumentation for the product's deliberately coarse
 * diagnostic regions. Production returns its children without a Profiler.
 */
export function ReactProfilerBoundary({
  id,
  children,
}: ReactProfilerBoundaryProps): ReactNode {
  if (!import.meta.env.DEV) return children;

  return (
    <Profiler id={id} onRender={onRender}>
      {children}
    </Profiler>
  );
}
