import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { useState } from 'react';
import { ReactProfilerBoundary } from '@/features/editor/devtools/ReactProfilerBoundary';
import {
  subscribeReactProfiler,
  type ReactCommitSample,
} from '@/features/editor/devtools/tabs/performance/reactProfilerBus';

function StatefulChild() {
  const [count, setCount] = useState(0);
  return (
    <button onClick={() => setCount((value) => value + 1)}>{count}</button>
  );
}

afterEach(cleanup);

describe('ReactProfilerBoundary', () => {
  it('publishes mount and update samples from the public React Profiler callback', () => {
    const samples: ReactCommitSample[] = [];
    const unsubscribe = subscribeReactProfiler((sample) =>
      samples.push(sample),
    );

    try {
      render(
        <ReactProfilerBoundary id='toolbar'>
          <StatefulChild />
        </ReactProfilerBoundary>,
      );

      expect(samples).toHaveLength(1);
      expect(samples[0]).toMatchObject({
        kind: 'react-commit',
        boundaryId: 'toolbar',
        phase: 'mount',
      });

      act(() => fireEvent.click(screen.getByRole('button')));

      expect(samples).toHaveLength(2);
      const update = samples[1]!;
      expect(update).toMatchObject({
        kind: 'react-commit',
        boundaryId: 'toolbar',
        phase: 'update',
      });
      expect(update.actualDurationMs).toBeGreaterThanOrEqual(0);
      expect(update.baseDurationMs).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(update.actualDurationMs)).toBe(true);
      expect(Number.isFinite(update.baseDurationMs)).toBe(true);
    } finally {
      unsubscribe();
    }
  });

  it('uses the public Profiler API behind a direct development guard', () => {
    const source = readFileSync(
      resolve(
        process.cwd(),
        'src/features/editor/devtools/ReactProfilerBoundary.tsx',
      ),
      'utf8',
    );

    expect(source).toContain('import { Profiler');
    expect(source).toContain('if (!import.meta.env.DEV) return children;');
    expect(source).not.toContain('__REACT_DEVTOOLS_GLOBAL_HOOK__');
    expect(source).not.toContain('react-devtools');
  });
});
