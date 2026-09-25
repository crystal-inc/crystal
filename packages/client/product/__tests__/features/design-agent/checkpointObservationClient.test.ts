import { afterEach, expect, it, vi } from 'vitest';
import { startCheckpointObservationClient } from '@/features/design-agent/checkpoints/checkpointObservationClient';
import { publishEditorExportChannel } from '@/features/editor/core/engine/editorExportCapability';
import type { DesignRunCheckpointProjectionV2 } from '@/features/design-agent/checkpoints/checkpointProjection';
const png = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jD1sAAAAASUVORK5CYII=',
    'base64',
  ),
);
afterEach(() => vi.useRealTimers());
it('captures only the assigned projected container and uploads bytes, then releases polling', async () => {
  vi.useFakeTimers();
  const proof = {
    runId: 'run',
    checkpointHash: `sha256:${'a'.repeat(64)}`,
    documentId: 'doc',
    logicalPageId: 'page',
    overlayGeneration: 1,
  };
  const request = {
    ...proof,
    artifactId: 'observation:one',
    scopeId: 'root',
    intentRevision: 0,
    cancelEpoch: 0,
    deadlineAtMs: Date.now() + 8000,
  };
  const exportNode = vi.fn(async () => ({
    ok: true as const,
    bytes: png,
    report: { outcomes: [] },
  }));
  const unpublish = publishEditorExportChannel({ exportNode });
  const snapshot = {
    lastGoodCheckpoint: null,
    blockedCheckpoint: null,
    bounds: null,
    viewProjected: true,
    presentationProof: proof,
    observationTargets: {
      root: {
        nodeId: 'native-root',
        bounds: { x: 0, y: 0, width: 100, height: 80 },
      },
    },
    activityTargets: {
      root: {
        nodeId: 'last-child',
        bounds: { x: 1, y: 1, width: 10, height: 10 },
        sequence: 1,
      },
    },
  };
  const projection: Pick<
    DesignRunCheckpointProjectionV2,
    'getSnapshot' | 'subscribe'
  > = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
  };
  const pending = vi.fn(async () => [request]);
  const complete = vi.fn(async () => ({
    status: 'UNAVAILABLE' as const,
    reason: 'CAPTURE_TIMEOUT' as const,
  }));
  const stop = startCheckpointObservationClient({
    projection,
    presentation: {
      awaitPresented: async () => proof,
      subscribeInvalidation: () => () => {},
    },
    documentId: 'doc',
    readRunId: () => 'run',
    pending,
    complete,
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(exportNode).toHaveBeenCalledWith('native-root', expect.any(Object));
  expect(complete).toHaveBeenCalledWith(
    {
      runId: 'run',
      artifactId: request.artifactId,
      result: {
        status: 'AVAILABLE',
        body: Buffer.from(png).toString('base64'),
      },
    },
    expect.any(AbortSignal),
  );
  stop();
  unpublish();
  await vi.advanceTimersByTimeAsync(2000);
  expect(pending).toHaveBeenCalledTimes(1);
});
