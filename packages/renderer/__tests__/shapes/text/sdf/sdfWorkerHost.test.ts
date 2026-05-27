import { describe, it, expect, vi } from 'vitest';

class FakeWorker {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  postedMessages: any[] = [];
  postMessage(msg: any, transfer?: Transferable[]) {
    this.postedMessages.push({ msg, transfer });
    queueMicrotask(() => {
      if (msg.type === 'generate') {
        const response = {
          type: 'generated',
          requestId: msg.requestId,
          glyphIds: msg.glyphIds,
          offsets: new Uint32Array(msg.glyphIds.length),
          sdfBitmaps: new ArrayBuffer(64 * 64 * 3 * msg.glyphIds.length),
          metrics: msg.glyphIds.map((id: number) => ({ glyphId: id, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 })),
        };
        this.onmessage?.(new MessageEvent('message', { data: response }));
      }
    });
  }
  terminate() {}
}

import { createSdfWorkerHost } from '../../../../src/shapes/text/sdf/sdfWorkerHost';

describe('createSdfWorkerHost', () => {
  it('roundtrips a request → response with the same requestId', async () => {
    const fakeWorker = new FakeWorker();
    const host = createSdfWorkerHost(fakeWorker as unknown as Worker);
    const fontBuffer = new ArrayBuffer(100);
    const result = await host.generate({
      fontBuffer,
      glyphIds: [65, 66, 67],
      codepoints: [65, 66, 67],
      axes: { wght: 400 },
      sdfSize: 64,
      pxRange: 4,
    });
    expect(result.glyphIds).toEqual([65, 66, 67]);
    expect(result.metrics.length).toBe(3);
    expect(result.sdfBitmaps.byteLength).toBe(64 * 64 * 3 * 3);
  });

  it('handles concurrent requests with separate requestIds', async () => {
    const fakeWorker = new FakeWorker();
    const host = createSdfWorkerHost(fakeWorker as unknown as Worker);
    const [a, b] = await Promise.all([
      host.generate({ fontBuffer: new ArrayBuffer(0), glyphIds: [1], codepoints: [1], axes: {}, sdfSize: 64, pxRange: 4 }),
      host.generate({ fontBuffer: new ArrayBuffer(0), glyphIds: [2], codepoints: [2], axes: {}, sdfSize: 64, pxRange: 4 }),
    ]);
    expect(a.glyphIds).toEqual([1]);
    expect(b.glyphIds).toEqual([2]);
  });

  it('rejects pending requests on destroy', async () => {
    const fakeWorker = new FakeWorker();
    // Override to never reply
    fakeWorker.postMessage = vi.fn();
    const host = createSdfWorkerHost(fakeWorker as unknown as Worker);
    const pending = host.generate({ fontBuffer: new ArrayBuffer(0), glyphIds: [1], codepoints: [1], axes: {}, sdfSize: 64, pxRange: 4 });
    host.destroy();
    await expect(pending).rejects.toThrow(/destroyed/i);
  });

  it('forwards glyphPathsSvg from worker response to caller', async () => {
    // Regression guard: the host's generate() returns the full SdfGenResponse
    // verbatim. If a future refactor flattens/transforms the response, this
    // test pins the parallel-array contract that downstream callers (the SDF
    // font store + vector-stroke path rendering) depend on.
    const expectedPaths = ['M 0 0 L 10 0 Z', 'M 5 0 L 15 0 Z'];
    const fakeWorker = new FakeWorker();
    fakeWorker.postMessage = function (msg: any) {
      this.postedMessages.push({ msg });
      queueMicrotask(() => {
        if (msg.type === 'generate') {
          const response = {
            type: 'generated',
            requestId: msg.requestId,
            glyphIds: msg.glyphIds,
            offsets: new Uint32Array(msg.glyphIds.length),
            sdfBitmaps: new ArrayBuffer(64 * 64 * 3 * msg.glyphIds.length),
            metrics: msg.glyphIds.map((id: number) => ({ glyphId: id, width: 64, height: 64, xOffset: 0, yOffset: 0, xAdvance: 32 })),
            fontMetrics: { fontSize: 64, lineHeight: 80, baseLineOffset: 16 },
            glyphPathsSvg: expectedPaths,
          };
          this.onmessage?.(new MessageEvent('message', { data: response }));
        }
      });
    };
    const host = createSdfWorkerHost(fakeWorker as unknown as Worker);
    const result = await host.generate({
      fontBuffer: new ArrayBuffer(100),
      glyphIds: [65, 66],
      codepoints: [65, 66],
      axes: { wght: 400 },
      sdfSize: 64,
      pxRange: 4,
    });
    expect(result.glyphPathsSvg).toEqual(expectedPaths);
    expect(result.glyphPathsSvg.length).toBe(result.glyphIds.length);
  });
});
