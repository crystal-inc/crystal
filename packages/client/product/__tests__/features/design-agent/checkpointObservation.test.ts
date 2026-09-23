import { afterEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  createCheckpointObservation,
  type CheckpointObservationTarget,
} from '@/features/design-agent/checkpoints/checkpointObservation';

// A real 1x1 PNG. The capture seam returns encoded renderer bytes, never metadata alone.
const png = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jD1sAAAAASUVORK5CYII=',
    'base64',
  ),
);
const identity = {
  runId: 'run',
  checkpointHash: 'sha256:checkpoint',
  documentId: 'doc',
  logicalPageId: 'page',
};
const request = {
  ...identity,
  artifactId: 'host-issued',
  scopeId: 'region',
  intentRevision: 0,
  cancelEpoch: 0,
  deadlineAtMs: 8000,
};
function setup() {
  const listeners = new Set<() => void>();
  const exportNode = vi.fn(async () => ({
    ok: true as const,
    bytes: png,
    report: { outcomes: [] },
  }));
  let target: CheckpointObservationTarget | null = {
    proof: { ...identity, overlayGeneration: 4 },
    nodeId: 'projected-region',
    bounds: { width: 100, height: 100 },
    channel: { exportNode },
  };
  const capture = createCheckpointObservation({
    read: (scopeId) => (scopeId === 'region' ? target : null),
    subscribe: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  });
  return {
    capture,
    exportNode,
    listeners,
    get target() {
      return target;
    },
    set target(value) {
      target = value;
    },
    invalidate() {
      for (const fn of listeners) fn();
    },
  };
}
afterEach(() => vi.useRealTimers());

it('binds actual bounded PNG bytes to the host identity and scoped rendered node', async () => {
  const h = setup();
  const result = await h.capture(request, new AbortController().signal);
  expect(result).toMatchObject({
    status: 'AVAILABLE',
    artifactId: request.artifactId,
    checkpointHash: request.checkpointHash,
    scopeId: request.scopeId,
    mediaType: 'image/png',
    width: 1,
    height: 1,
    byteLength: png.length,
    observationHash: `sha256:${createHash('sha256').update(png).digest('hex')}`,
  });
  expect(result.status === 'AVAILABLE' && result.bytes).toEqual(png);
  expect(h.exportNode).toHaveBeenCalledWith(
    'projected-region',
    expect.objectContaining({
      format: 'png',
      contentsOnly: true,
      scale: 1,
      limits: expect.objectContaining({
        maxPixels: 4_000_000,
        maxBytes: 2_097_152,
        maxMs: 8_000,
      }),
    }),
  );
  expect(h.listeners.size).toBe(0);
});

it.each(['runId', 'checkpointHash', 'documentId', 'logicalPageId'] as const)(
  'refuses a mismatching %s before export',
  async (key) => {
    const h = setup();
    expect(
      await h.capture(
        { ...request, [key]: 'other' },
        new AbortController().signal,
      ),
    ).toEqual({ status: 'UNAVAILABLE', reason: 'STALE_CHECKPOINT' });
    expect(h.exportNode).not.toHaveBeenCalled();
  },
);

it('does not export an unassigned scope or an absent renderer', async () => {
  const h = setup();
  expect(
    await h.capture(
      { ...request, scopeId: 'neighbour' },
      new AbortController().signal,
    ),
  ).toEqual({ status: 'UNAVAILABLE', reason: 'NO_RENDERER' });
  h.target = null;
  expect(await h.capture(request, new AbortController().signal)).toEqual({
    status: 'UNAVAILABLE',
    reason: 'NO_RENDERER',
  });
  expect(h.exportNode).not.toHaveBeenCalled();
});

it.each(['page', 'checkpoint', 'overlay'] as const)(
  'discards bytes when %s changes during capture',
  async (kind) => {
    const h = setup();
    let resolve!: (value: Awaited<ReturnType<typeof h.exportNode>>) => void;
    h.exportNode.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const pending = h.capture(request, new AbortController().signal);
    if (kind === 'page')
      h.target = {
        ...h.target!,
        proof: { ...h.target!.proof, logicalPageId: 'other' },
      };
    if (kind === 'checkpoint')
      h.target = {
        ...h.target!,
        proof: { ...h.target!.proof, checkpointHash: 'other' },
      };
    h.invalidate();
    resolve({ ok: true, bytes: png, report: { outcomes: [] } });
    expect(await pending).toEqual({
      status: 'UNAVAILABLE',
      reason: 'STALE_CHECKPOINT',
    });
    expect(h.listeners.size).toBe(0);
  },
);

it('times out an uncooperative exporter without cancelling the design run', async () => {
  vi.useFakeTimers();
  const h = setup();
  h.exportNode.mockImplementation(() => new Promise(() => {}));
  const parent = new AbortController();
  const pending = h.capture(request, parent.signal);
  await vi.advanceTimersByTimeAsync(8_000);
  expect(await pending).toEqual({
    status: 'UNAVAILABLE',
    reason: 'CAPTURE_TIMEOUT',
  });
  expect(parent.signal.aborted).toBe(false);
  expect(h.listeners.size).toBe(0);
});

it('bounds allocation through scale and rejects an oversized actual raster', async () => {
  const h = setup();
  h.target = { ...h.target!, bounds: { width: 4_000, height: 4_000 } };
  const oversized = png.slice();
  new DataView(oversized.buffer).setUint32(16, 4_000);
  new DataView(oversized.buffer).setUint32(20, 4_000);
  h.exportNode.mockResolvedValue({
    ok: true,
    bytes: oversized,
    report: { outcomes: [] },
  });
  expect(await h.capture(request, new AbortController().signal)).toEqual({
    status: 'UNAVAILABLE',
    reason: 'LIMIT_EXCEEDED',
  });
  expect(h.exportNode).toHaveBeenCalledWith(
    'projected-region',
    expect.objectContaining({ scale: 0.5 }),
  );
});

it('refuses oversized bytes and non-PNG output', async () => {
  const h = setup();
  for (const bytes of [new Uint8Array(2_097_153), new Uint8Array([1, 2, 3])]) {
    h.exportNode.mockResolvedValue({
      ok: true,
      bytes,
      report: { outcomes: [] },
    });
    expect(
      (await h.capture(request, new AbortController().signal)).status,
    ).toBe('UNAVAILABLE');
  }
});

it('aborts capture promptly on explicit cancellation', async () => {
  const h = setup();
  const parent = new AbortController();
  h.exportNode.mockImplementation(() => new Promise(() => {}));
  const pending = h.capture(request, parent.signal);
  parent.abort();
  expect(await pending).toEqual({ status: 'UNAVAILABLE', reason: 'CANCELLED' });
  expect(h.listeners.size).toBe(0);
});
