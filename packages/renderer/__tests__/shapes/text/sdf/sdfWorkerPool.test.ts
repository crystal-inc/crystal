import { describe, it, expect, vi } from 'vitest';
import { createSdfWorkerPool } from '../../../../src/shapes/text/sdf/sdfWorkerPool';
import type { SdfWorkerHost, GenerateInput } from '../../../../src/shapes/text/sdf/sdfWorkerHost';
import type { SdfGenResponse } from '../../../../src/shapes/text/sdf/workerMessages';

function makeFakeHost(id: number): SdfWorkerHost & { _id: number; _calls: number } {
  const host: SdfWorkerHost & { _id: number; _calls: number } = {
    _id: id,
    _calls: 0,
    initWasm: vi.fn(async () => {}),
    generate: vi.fn(async function (input: GenerateInput): Promise<SdfGenResponse> {
      host._calls++;
      return {
        type: 'generated',
        requestId: 1,
        glyphIds: input.glyphIds,
        offsets: new Uint32Array(input.glyphIds.length),
        sdfBitmaps: new ArrayBuffer(0),
        metrics: input.glyphIds.map((id) => ({
          glyphId: id,
          width: 0,
          height: 0,
          xOffset: 0,
          yOffset: 0,
          xAdvance: 0,
        })),
        fontMetrics: { fontSize: 64, lineHeight: 80, baseLineOffset: 16, upem: 1000 },
        glyphPathsSvg: input.glyphIds.map(() => ''),
      };
    }),
    destroy: vi.fn(),
  };
  return host;
}

const baseInput: GenerateInput = {
  fontKey: 'font-a',
  fontBuffer: new ArrayBuffer(0),
  glyphIds: [65],
  codepoints: [65],
  axes: {},
  sdfSize: 64,
  pxRange: 4,
};

describe('createSdfWorkerPool', () => {
  it('throws when constructed with zero workers', () => {
    expect(() => createSdfWorkerPool([])).toThrow(/at least one worker/i);
  });

  it('pins all same-fontKey bakes to one worker (cache stays warm)', async () => {
    const hosts = [makeFakeHost(0), makeFakeHost(1), makeFakeHost(2), makeFakeHost(3)];
    const pool = createSdfWorkerPool(hosts);
    // A typing burst into ONE font — every bake must land on the same worker
    // so its 1-entry per-font cache is reused instead of re-parsing.
    for (let i = 0; i < 8; i++) {
      await pool.generate({ ...baseInput, fontKey: 'font-a', fontBuffer: new ArrayBuffer(0) });
    }
    const handled = hosts.filter((h) => h._calls > 0);
    expect(handled).toHaveLength(1);
    expect(handled[0]!._calls).toBe(8);
  });

  it('spreads distinct fontKeys round-robin across workers', async () => {
    const hosts = [makeFakeHost(0), makeFakeHost(1), makeFakeHost(2), makeFakeHost(3)];
    const pool = createSdfWorkerPool(hosts);
    // Four distinct fonts (doc-open) → one per worker, fanned out.
    for (const fontKey of ['font-a', 'font-b', 'font-c', 'font-d']) {
      await pool.generate({ ...baseInput, fontKey, fontBuffer: new ArrayBuffer(0) });
    }
    expect(hosts[0]!._calls).toBe(1);
    expect(hosts[1]!._calls).toBe(1);
    expect(hosts[2]!._calls).toBe(1);
    expect(hosts[3]!._calls).toBe(1);
  });

  it('keeps the same worker for a fontKey across interleaved fonts', async () => {
    const hosts = [makeFakeHost(0), makeFakeHost(1)];
    const pool = createSdfWorkerPool(hosts);
    // font-a assigned worker 0, font-b assigned worker 1 (round-robin on
    // first sight); re-baking either routes back to its pinned worker.
    await pool.generate({ ...baseInput, fontKey: 'font-a', fontBuffer: new ArrayBuffer(0) });
    await pool.generate({ ...baseInput, fontKey: 'font-b', fontBuffer: new ArrayBuffer(0) });
    await pool.generate({ ...baseInput, fontKey: 'font-a', fontBuffer: new ArrayBuffer(0) });
    await pool.generate({ ...baseInput, fontKey: 'font-b', fontBuffer: new ArrayBuffer(0) });
    await pool.generate({ ...baseInput, fontKey: 'font-a', fontBuffer: new ArrayBuffer(0) });
    expect(hosts[0]!._calls).toBe(3); // font-a × 3
    expect(hosts[1]!._calls).toBe(2); // font-b × 2
  });

  it('wraps the round-robin assignment counter when distinct fonts exceed pool size', async () => {
    const hosts = [makeFakeHost(0), makeFakeHost(1), makeFakeHost(2)];
    const pool = createSdfWorkerPool(hosts);
    // 7 distinct fonts, 3 workers — assignment wraps: w0,w1,w2,w0,w1,w2,w0.
    for (const fontKey of ['f0', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6']) {
      await pool.generate({ ...baseInput, fontKey, fontBuffer: new ArrayBuffer(0) });
    }
    expect(hosts[0]!._calls).toBe(3); // f0, f3, f6
    expect(hosts[1]!._calls).toBe(2); // f1, f4
    expect(hosts[2]!._calls).toBe(2); // f2, f5
  });

  it('returns the response from the worker that handled the request', async () => {
    const hosts = [makeFakeHost(0)];
    const pool = createSdfWorkerPool(hosts);
    const result = await pool.generate({
      ...baseInput,
      fontBuffer: new ArrayBuffer(0),
      glyphIds: [65, 66, 67],
      codepoints: [65, 66, 67],
    });
    expect(result.glyphIds).toEqual([65, 66, 67]);
    expect(result.type).toBe('generated');
  });

  it('initWasm fans out to ALL workers', async () => {
    const hosts = [makeFakeHost(0), makeFakeHost(1), makeFakeHost(2)];
    const pool = createSdfWorkerPool(hosts);
    await pool.initWasm(new ArrayBuffer(16));
    expect(hosts[0]!.initWasm).toHaveBeenCalledOnce();
    expect(hosts[1]!.initWasm).toHaveBeenCalledOnce();
    expect(hosts[2]!.initWasm).toHaveBeenCalledOnce();
  });

  it('initWasm slices the bytes per worker (transferable detach safety)', async () => {
    const hosts = [makeFakeHost(0), makeFakeHost(1)];
    const pool = createSdfWorkerPool(hosts);
    const bytes = new ArrayBuffer(64);
    await pool.initWasm(bytes);
    // Each worker received its own ArrayBuffer (not the same reference).
    // Using `slice(0)` produces independent buffers — verifies pool doesn't
    // share one buffer across all worker postMessages.
    const arg0 = (hosts[0]!.initWasm as ReturnType<typeof vi.fn>).mock.calls[0]![0] as ArrayBuffer;
    const arg1 = (hosts[1]!.initWasm as ReturnType<typeof vi.fn>).mock.calls[0]![0] as ArrayBuffer;
    expect(arg0).not.toBe(arg1);
    expect(arg0.byteLength).toBe(64);
    expect(arg1.byteLength).toBe(64);
  });

  it('destroy tears down every worker', () => {
    const hosts = [makeFakeHost(0), makeFakeHost(1)];
    const pool = createSdfWorkerPool(hosts);
    pool.destroy();
    expect(hosts[0]!.destroy).toHaveBeenCalledOnce();
    expect(hosts[1]!.destroy).toHaveBeenCalledOnce();
  });

  it('round-robin assignment continues across many distinct fonts without overflow / wrap bugs', async () => {
    const hosts = [makeFakeHost(0), makeFakeHost(1), makeFakeHost(2)];
    const pool = createSdfWorkerPool(hosts);
    // 30 distinct fonts, 3 workers — assignment wraps evenly, each gets 10.
    for (let i = 0; i < 30; i++) {
      await pool.generate({ ...baseInput, fontKey: `font-${i}`, fontBuffer: new ArrayBuffer(0) });
    }
    expect(hosts[0]!._calls).toBe(10);
    expect(hosts[1]!._calls).toBe(10);
    expect(hosts[2]!._calls).toBe(10);
  });
});
