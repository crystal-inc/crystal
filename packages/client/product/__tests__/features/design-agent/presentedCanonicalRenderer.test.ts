import { describe, expect, it, vi } from 'vitest';
import {
  createPresentedCanonicalRenderer,
  type PresentedCanvasSourceV2,
} from '@/features/design-agent/checkpoints/presentedCanonicalRenderer';
import { WorkspaceDoc } from '@repo/workspace';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
const tick = async () => {
  for (let n = 0; n < 8; n++) await Promise.resolve();
};
async function fixture() {
  const document = await WorkspaceDoc.createEphemeral({ workspaceId: 'doc' });
  const page = document.getPage(document.addPage('Page'))!;
  const head = createWorkspaceHeadController('doc');
  head.publishApplied({
    generation: 1,
    serverSequence: 8,
    stateHash: `sha256:${'a'.repeat(64)}`,
    lastDesignAgentReceipt: {
      committedRevision: 'committed-revision',
    } as never,
  });
  let resolve!: (value: boolean) => void;
  const signals: AbortSignal[] = [];
  const engine = {
    id: 'engine-1',
    beginReset: async () => {},
    endReset: () => {},
    resync: () => {},
    settleApplied: async () => true,
    awaitPresentedScene: vi.fn((signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<boolean>((done) => {
        resolve = done;
      });
    }),
  };
  let current: PresentedCanvasSourceV2 | null = {
    document,
    pageId: page.id,
    graph: page.sceneGraph,
    engine,
    head: head.store,
  };
  const sources = new Set<() => void>();
  const store = createPresentedCanonicalRenderer({
    read: () => current,
    subscribe: (fn) => {
      sources.add(fn);
      return () => sources.delete(fn);
    },
  });
  const off = store.subscribe(() => {});
  return {
    document,
    store,
    head,
    engine,
    signals,
    off,
    complete(value = true) {
      resolve(value);
    },
    change(
      change: (
        value: PresentedCanvasSourceV2,
      ) => PresentedCanvasSourceV2 | null,
    ) {
      current = change(current!);
      for (const fn of sources) fn();
    },
  };
}

describe('actual presented canonical canvas witness', () => {
  it('requires independent presentation before attaching the exact applied canonical head', async () => {
    const f = await fixture();
    await tick();
    expect(f.store.getSnapshot().serverSequence).toBeNull();
    f.complete();
    await tick();
    expect(f.store.getSnapshot()).toMatchObject({
      documentId: 'doc',
      generation: 1,
      serverSequence: 8,
      committedRevision: 'committed-revision',
    });
    f.off();
    await f.document.destroy();
  });
  it.each(['document', 'engine', 'page', 'head'] as const)(
    'discards an old presentation after %s rebind',
    async (kind) => {
      const f = await fixture();
      await tick();
      const old = f.complete;
      // Keep the first engine completion reachable independently of a new capture.
      f.engine.awaitPresentedScene.mockImplementationOnce(async () => false);
      if (kind === 'head') f.head.setConnectivity('reconnecting');
      else
        f.change((value) =>
          kind === 'document'
            ? null
            : kind === 'engine'
              ? {
                  ...value,
                  engine: {
                    ...value.engine,
                    id: 'engine-2',
                    awaitPresentedScene: async () => false,
                  },
                }
              : { ...value, pageId: 'other-page', graph: {} },
        );
      expect(f.signals[0]?.aborted).toBe(true);
      old();
      await tick();
      expect(f.store.getSnapshot().serverSequence).toBeNull();
      f.off();
      await f.document.destroy();
    },
  );
  it('cancels when the canvas owner disappears and never publishes its late completion', async () => {
    const f = await fixture();
    await tick();
    f.off();
    expect(f.signals[0]?.aborted).toBe(true);
    f.complete();
    await tick();
    expect(f.store.getSnapshot().serverSequence).toBeNull();
    await f.document.destroy();
  });
});
