import { it, expect, vi } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  createCheckpointPresentationPort,
  type CheckpointPresentationSources,
} from '../../../src/features/design-agent/checkpoints/presentedCheckpoint';
const expected = {
  runId: 'r',
  checkpointHash: 'h',
  documentId: 'd',
  logicalPageId: 'p',
  overlayGeneration: 7,
};
it.each(['unchanged', 'page', 'overlay', 'abort'] as const)(
  'accepts only the exact native presentation: %s',
  async (change) => {
    let complete!: (value: boolean) => void;
    const invalidations = new Set<() => void>();
    const graph = createStandaloneSceneGraph();
    const engine = {
      id: 'e',
      beginReset: vi.fn(),
      endReset: vi.fn(),
      resync: vi.fn(),
      settleApplied: vi.fn(),
      awaitPresentedScene: vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            complete = resolve;
          }),
      ),
    };
    let source = {
      documentId: 'd',
      logicalPageId: 'p',
      graph,
      localScene: new LocalScene(graph),
      engine,
      subscribeInvalidation: (fn: () => void) => {
        invalidations.add(fn);
        return () => {
          invalidations.delete(fn);
        };
      },
    };
    const sources: CheckpointPresentationSources = {
      read: () => source,
      subscribe: () => () => {},
    };
    const controller = new AbortController();
    const pending = createCheckpointPresentationPort(sources).awaitPresented(
      expected,
      controller.signal,
    );
    if (change === 'page') source = { ...source, logicalPageId: 'other' };
    if (change === 'overlay') invalidations.forEach((fn) => fn());
    if (change === 'abort') {
      controller.abort();
      expect(invalidations.size).toBe(0);
    }
    complete(true);
    expect(await pending).toEqual(change === 'unchanged' ? expected : null);
    expect(invalidations.size).toBe(0);
  },
);
