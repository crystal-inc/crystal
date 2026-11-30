import { afterEach, expect, it } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { LandingPort, LandingProgress } from '@repo/renderer';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { useStagedLayers } from '@/features/editor/ui/layers/hooks/useStagedLayers';

afterEach(cleanup);

function sessionWithLandings() {
  const listeners = new Set<(progress: LandingProgress) => void>();
  const stagingListeners = new Set<() => void>();
  const landings = {
    subscribe: (listener: (progress: LandingProgress) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeStaging: (listener: () => void) => {
      stagingListeners.add(listener);
      return () => stagingListeners.delete(listener);
    },
    isStaged: () => false,
  } as unknown as LandingPort;
  const session = {
    getEngine: () => ({ landings }),
    subscribeRenderer: () => () => {},
  } as unknown as CanvasSession;
  const progress = (stagedSetChanged: boolean) =>
    act(() => {
      if (stagedSetChanged)
        for (const listener of stagingListeners) listener();
      for (const listener of listeners)
        listener({
          id: 1,
          source: 'explicit',
          phase: 'processing',
          nodes: 1200,
          done: 10,
        });
    });
  return { session, progress };
}

it('re-projects only when the staged set changes, not on every slice', () => {
  const { session, progress } = sessionWithLandings();
  const versions: number[] = [];
  function Probe() {
    versions.push(useStagedLayers().version);
    return null;
  }
  render(
    <CanvasSessionProvider value={session}>
      <Probe />
    </CanvasSessionProvider>,
  );
  const settled = versions.at(-1);
  progress(false);
  progress(false);
  expect(versions.at(-1)).toBe(settled);
  progress(true);
  expect(versions.at(-1)).not.toBe(settled);
});
