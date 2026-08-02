import { describe, it, expect } from 'vitest';
import type { ExportError, ExportResult } from '@repo/engine/export';
import {
  createRenderCoreExportChannel,
  createAsyncRenderCoreExportChannel,
  createStubExportChannel,
  EXPORT_FORMAT_CODE,
  EXPORT_STEP_BUDGET_MS,
  DEFAULT_JPEG_QUALITY,
  type ExportStep,
  type ExportStepScheduler,
  type RenderCoreExportExports,
  type RenderCoreAsyncExport,
} from '../../../src/render-core/readback/ExportChannel';

const PTR = 128;
const PDF_PTR = 512;

interface NodeCall {
  id: number;
  scale: number;
  format: number;
  quality: number;
  contentsOnly: number;
}
interface RegionCall {
  viewportX: number;
  viewportY: number;
  scale: number;
  width: number;
  height: number;
  dpr: number;
  background: number;
}

/**
 * A miniature render-core export engine: a QUEUE of requests, a step that
 * advances the front one and reports Partial until its work is spent, and a take
 * that ALWAYS retires the front request and starts the next.
 *
 * The fidelity that matters is the job model, not the pixels. Two pieces of it
 * are load-bearing here and both are render-core's actual behaviour: a second
 * request WAITS rather than displacing the first (`RenderState::export_queue`),
 * and a take on an unfinished job drops it and yields nothing — which is the
 * whole cancellation ABI, so a mock that only modelled the happy path would let
 * the abort path pass while doing nothing.
 *
 * `jobPayloads` gives request `i` its own bytes, which is what lets a test say
 * "this caller got ITS export" rather than "a caller got bytes".
 */
function mockModule(
  payload: number[],
  options: {
    pdfPayload?: number[];
    steps?: number;
    budgets?: number[];
    jobPayloads?: number[][];
  } = {},
): {
  mod: RenderCoreExportExports;
  calls: NodeCall[];
  regionCalls: RegionCall[];
  pdfCalls: { id: number; contentsOnly: number }[];
  counts: { steps: number; takes: number };
} {
  const heap = new Uint8Array(1024);
  heap.set(options.pdfPayload ?? [], PDF_PTR);
  const calls: NodeCall[] = [];
  const regionCalls: RegionCall[] = [];
  const pdfCalls: { id: number; contentsOnly: number }[] = [];
  const counts = { steps: 0, takes: 0 };
  const totalSteps = options.steps ?? 1;

  const queue: { remaining: number; bytes: number[] }[] = [];
  let started = 0;
  let takeLen = 0;

  const start = (): void => {
    queue.push({
      remaining: totalSteps,
      bytes: options.jobPayloads?.[started] ?? payload,
    });
    started += 1;
  };

  const mod: RenderCoreExportExports = {
    _export_node: (id, scale, format, quality, contentsOnly) => {
      calls.push({ id, scale, format, quality, contentsOnly });
      start();
    },
    _export_region: (viewportX, viewportY, scale, width, height, dpr, background) => {
      regionCalls.push({ viewportX, viewportY, scale, width, height, dpr, background });
      start();
    },
    _export_step: (budgetMs) => {
      counts.steps += 1;
      options.budgets?.push(budgetMs);
      const job = queue[0];
      if (!job) return 0; // no job → Full, exactly like the Rust step
      job.remaining -= 1;
      return job.remaining > 0 ? 1 : 0;
    },
    _export_take: () => {
      counts.takes += 1;
      // Unconditional take: a finished job yields its bytes, an unfinished one is
      // dropped and yields nothing. Either way the request is retired and the
      // next one is now the job being served.
      const job = queue.shift();
      const finished = job !== undefined && job.remaining <= 0;
      takeLen = finished ? job.bytes.length : 0;
      if (finished) heap.set(job.bytes, PTR);
      return PTR;
    },
    _export_take_len: () => takeLen,
    _export_node_pdf: (id, contentsOnly) => {
      pdfCalls.push({ id, contentsOnly });
      return PDF_PTR;
    },
    _export_node_pdf_len: () => (options.pdfPayload ?? []).length,
    HEAPU8: heap,
  };
  return { mod, calls, regionCalls, pdfCalls, counts };
}

/** Drives every queued step the moment it is handed over — the shape a driver
 *  that owns no visible frame (the workspace-preview baker) uses. */
const immediate: ExportStepScheduler = (step) => step.run();

/** Collects steps so a test can advance the export one "frame" at a time, or
 *  abandon what is still queued the way a torn-down driver does. */
function frameScheduler(): {
  scheduleStep: ExportStepScheduler;
  pump(max?: number): number;
  abandonQueued(): void;
} {
  const queue: ExportStep[] = [];
  return {
    scheduleStep: (step) => queue.push(step),
    pump(max = 32): number {
      let ran = 0;
      while (queue.length > 0 && ran < max) {
        queue.shift()!.run();
        ran += 1;
      }
      return ran;
    },
    abandonQueued(): void {
      for (const step of queue.splice(0)) step.abandon();
    },
  };
}

// A minimal, valid-looking PNG magic + a few bytes — the channel is format-opaque
// (the bytes are whatever Rust encoded), so any distinctive sequence pins the copy.
const FAKE_PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03];
const FAKE_JPG = [0xff, 0xd8, 0xff, 0xe0, 0xaa, 0xbb];
// `%PDF-1.7` magic — the vector PDF the krilla emitter serializes (the channel is
// byte-opaque; this sequence pins the copy off the heap for the PDF path).
const FAKE_PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37];

const REGION_OPTIONS = {
  viewport: { x: 0, y: 0, scale: 1 },
  width: 10,
  height: 10,
  dpr: 1,
  background: 0xffffff,
};

/** Narrow an {@link ExportResult} to its bytes, throwing a legible message on the
 *  error tag so a wrong outcome fails with the reason, not a `undefined` access. */
function okBytes(result: ExportResult): Uint8Array {
  if (!result.ok) throw new Error(`expected ok, got error ${JSON.stringify(result.error)}`);
  return result.bytes;
}
/** Narrow to the error tag (the never-silent outcome the bounding tests assert). */
function errorOf(result: ExportResult): ExportError {
  if (result.ok) throw new Error('expected an error result, got ok');
  return result.error;
}
/** The `detail` string of a failure, or `''` when the error kind carries none. */
function detailOf(result: ExportResult): string {
  const error = errorOf(result);
  return 'detail' in error && error.detail ? error.detail : '';
}

describe('createRenderCoreExportChannel', () => {
  it('returns ok with the exact encoded bytes off the heap + an empty (all-faithful) report (PNG)', async () => {
    const { mod, calls } = mockModule(FAKE_PNG);
    const channel = createRenderCoreExportChannel(mod, () => 7, { scheduleStep: immediate });

    const result = await channel.exportNode('node-a', { scale: 2, format: 'png' });

    expect(result.ok).toBe(true);
    expect(Array.from(okBytes(result))).toEqual(FAKE_PNG);
    // A fresh copy, not a view onto the (detachable) heap.
    expect(okBytes(result).byteLength).toBe(FAKE_PNG.length);
    // Raster bakes faithfully → an honest, empty report (no per-element loss).
    expect(result.ok && result.report.outcomes).toEqual([]);
    // Interned id + scale + the PNG format code + default quality crossed correctly.
    expect(calls).toEqual([
      { id: 7, scale: 2, format: EXPORT_FORMAT_CODE.png, quality: DEFAULT_JPEG_QUALITY, contentsOnly: 1 },
    ]);
  });

  it('maps the jpg format code and passes an explicit quality', async () => {
    const { mod, calls } = mockModule(FAKE_JPG);
    const channel = createRenderCoreExportChannel(mod, () => 3, { scheduleStep: immediate });

    const result = await channel.exportNode('node-b', { scale: 1, format: 'jpg', quality: 80 });

    expect(Array.from(okBytes(result))).toEqual(FAKE_JPG);
    expect(calls[0]).toEqual({ id: 3, scale: 1, format: EXPORT_FORMAT_CODE.jpg, quality: 80, contentsOnly: 1 });
  });

  it('passes contentsOnly=false across the wasm ABI', async () => {
    const { mod, calls } = mockModule(FAKE_PNG);
    await createRenderCoreExportChannel(mod, () => 3, { scheduleStep: immediate }).exportNode('node-b', {
      scale: 1,
      format: 'png',
      contentsOnly: false,
    });
    expect(calls[0]!.contentsOnly).toBe(0);
  });

  it('rounds a fractional quality to an integer for the u32 FFI', async () => {
    const { mod, calls } = mockModule(FAKE_JPG);
    const channel = createRenderCoreExportChannel(mod, () => 1, { scheduleStep: immediate });
    await channel.exportNode('n', { scale: 1, format: 'jpg', quality: 82.7 });
    expect(calls[0]!.quality).toBe(83);
  });

  it('fails (never-silent) for an unknown / retired id without calling wasm', async () => {
    const { mod, calls } = mockModule(FAKE_PNG);
    const channel = createRenderCoreExportChannel(mod, () => undefined, { scheduleStep: immediate });
    expect(errorOf(await channel.exportNode('gone', { scale: 2, format: 'png' })).kind).toBe('failed');
    expect(calls).toEqual([]);
  });

  it('fails for a non-positive scale without calling wasm', async () => {
    const { mod, calls } = mockModule(FAKE_PNG);
    const channel = createRenderCoreExportChannel(mod, () => 7, { scheduleStep: immediate });
    expect(errorOf(await channel.exportNode('n', { scale: 0, format: 'png' })).kind).toBe('failed');
    expect(errorOf(await channel.exportNode('n', { scale: -1, format: 'png' })).kind).toBe('failed');
    expect(calls).toEqual([]);
  });

  it('fails when render-core produced an empty buffer (never-silent)', async () => {
    // len 0 → "no export" (unknown id / over-cap / alloc failure on the Rust side,
    // or a job an incoming delta cancelled).
    const { mod } = mockModule([]);
    const channel = createRenderCoreExportChannel(mod, () => 5, { scheduleStep: immediate });
    expect(errorOf(await channel.exportNode('n', { scale: 2, format: 'png' })).kind).toBe('failed');
  });

  it('fails rather than slicing a node export with an unsafe FFI pointer or length', async () => {
    const { mod } = mockModule(FAKE_PNG);
    mod._export_take = () => 1020;
    mod._export_take_len = () => 16;
    const channel = createRenderCoreExportChannel(mod, () => 1, { scheduleStep: immediate });
    expect(errorOf(await channel.exportNode('n', { scale: 1, format: 'png' })).kind).toBe('failed');
  });

  it('fails when the pointer is 0 even though the length looks valid', async () => {
    // A null pointer with a positive length is the shape that slices
    // `HEAPU8[0..len]` and hands back the head of the heap AS A SUCCESSFUL
    // export — the one way this channel could ever publish a placeholder image.
    const { mod } = mockModule(FAKE_PNG);
    mod._export_take = () => 0;
    mod._export_take_len = () => 4;
    const channel = createRenderCoreExportChannel(mod, () => 9, { scheduleStep: immediate });
    expect(errorOf(await channel.exportNode('n', { scale: 1, format: 'png' })).kind).toBe('failed');
  });

  it('fails when the PDF pointer is 0 even though the length looks valid', async () => {
    const { mod } = mockModule(FAKE_PNG, { pdfPayload: FAKE_PDF });
    mod._export_node_pdf = () => 0;
    const channel = createRenderCoreExportChannel(mod, () => 9, { scheduleStep: immediate });
    expect(errorOf(await channel.exportNode('n', { scale: 1, format: 'pdf' })).kind).toBe('failed');
  });

  it('reads the region bytes through the same take, after the job reports Full', async () => {
    const REGION_BYTES = [1, 2, 3, 4, 5, 6];
    const { mod, regionCalls } = mockModule(REGION_BYTES);
    const channel = createRenderCoreExportChannel(mod, () => 1, { scheduleStep: immediate });

    const result = await channel.exportRegion({ ...REGION_OPTIONS, viewport: { x: 4, y: 5, scale: 2 } });

    expect(result.ok).toBe(true);
    expect(result.ok && [...result.bytes]).toEqual(REGION_BYTES);
    // The FFI argument order is a cross-language contract.
    expect(regionCalls).toEqual([
      { viewportX: 4, viewportY: 5, scale: 2, width: 10, height: 10, dpr: 1, background: 0xffffff },
    ]);
  });

  it('reports region export as unavailable when the host has no region ABI', async () => {
    const { mod } = mockModule(FAKE_PNG);
    delete mod._export_region;
    const result = await createRenderCoreExportChannel(mod, () => 1, { scheduleStep: immediate }).exportRegion(
      REGION_OPTIONS,
    );
    expect(errorOf(result).kind).toBe('failed');
    expect(detailOf(result)).toContain('region export is unavailable');
  });

  it('fails (never throws) when a wasm export traps, and names what threw', async () => {
    // A wasm abort/OOM in the FFI must degrade to a typed failure, not escape as an
    // unhandled rejection (the export op is called as `void runExport(...)`).
    const { mod } = mockModule(FAKE_PNG);
    mod._export_node = () => {
      throw new Error('wasm abort');
    };
    const channel = createRenderCoreExportChannel(mod, () => 5, { scheduleStep: immediate });
    const result = await channel.exportNode('n', { scale: 1, format: 'png' });
    expect(errorOf(result).kind).toBe('failed');
    expect(detailOf(result)).toContain('wasm abort');
  });

  it('names the missing symbol when the wasm binary and the bundle disagree on the ABI', async () => {
    // The failure mode this whole channel was rebuilt for: an export the TS side
    // calls but the wasm binary no longer exports. Reporting it as a generic trap
    // sends the reader hunting an OOM that never happened.
    const { mod } = mockModule(FAKE_PNG);
    delete (mod as Partial<RenderCoreExportExports>)._export_step;
    const channel = createRenderCoreExportChannel(mod, () => 5, { scheduleStep: immediate });
    const result = await channel.exportNode('n', { scale: 1, format: 'png' });
    expect(errorOf(result).kind).toBe('failed');
    expect(detailOf(result)).toContain('_export_step');
  });

  describe('budgeted, resumable job', () => {
    it('starts no work synchronously and returns the bytes once the driver has stepped it to Full', async () => {
      const budgets: number[] = [];
      const { mod, counts } = mockModule(FAKE_PNG, { steps: 3, budgets });
      const frames = frameScheduler();
      const channel = createRenderCoreExportChannel(mod, () => 1, frames);

      const pending = channel.exportRegion(REGION_OPTIONS);
      // The job started, but not a single step ran: a channel that drained the
      // loop itself would block the canvas for the whole export.
      expect(counts.steps).toBe(0);

      expect(frames.pump()).toBe(3);
      const result = await pending;

      expect(counts.steps).toBe(3);
      expect(result.ok && [...result.bytes]).toEqual(FAKE_PNG);
      // Every step is handed the same fixed slice — the export never negotiates
      // for whatever the frame had left over.
      expect(budgets).toEqual([EXPORT_STEP_BUDGET_MS, EXPORT_STEP_BUDGET_MS, EXPORT_STEP_BUDGET_MS]);
    });

    it('takes the bytes exactly once, after the last step', async () => {
      const { mod, counts } = mockModule(FAKE_PNG, { steps: 2 });
      const frames = frameScheduler();
      const channel = createRenderCoreExportChannel(mod, () => 1, frames);

      const pending = channel.exportNode('n', { scale: 1, format: 'png' });
      frames.pump();
      await pending;

      // A take mid-job would DROP the job (it is the cancel), so an early or
      // repeated take is a silently broken export, not a wasted call.
      expect(counts.takes).toBe(1);
    });

    it('stops rather than spinning when the core reports it has no export state', async () => {
      // `_export_step` shares `render`'s vocabulary: 0 Full / 1 Partial /
      // NEGATIVE no-state. A driver testing `!== 0` for Partial would re-arm
      // forever against an uninitialized core.
      const { mod, counts } = mockModule(FAKE_PNG);
      mod._export_step = () => {
        counts.steps += 1;
        return -1;
      };
      const frames = frameScheduler();
      const channel = createRenderCoreExportChannel(mod, () => 1, frames);

      const pending = channel.exportNode('n', { scale: 1, format: 'png' });
      frames.pump();

      expect(errorOf(await pending).kind).toBe('failed');
      expect(counts.steps).toBe(1);
    });

    it('drops the job in O(1) when the driver abandons it, instead of stepping it out', async () => {
      // A teardown must not pay for the remainder of a bake nobody is waiting
      // for: abandoning takes the job (render-core's only cancel) and settles.
      const { mod, counts } = mockModule(FAKE_PNG, { steps: 100 });
      const frames = frameScheduler();
      const channel = createRenderCoreExportChannel(mod, () => 1, frames);

      const pending = channel.exportNode('n', { scale: 1, format: 'png' });
      frames.pump(1);
      frames.abandonQueued();

      expect(errorOf(await pending).kind).toBe('cancelled');
      // One step ran before the abandon; the other 99 were never spent.
      expect(counts.steps).toBe(1);
      expect(counts.takes).toBe(1);
    });

    it('abandons an aborted job mid-flight and reports it cancelled', async () => {
      const { mod, counts } = mockModule(FAKE_PNG, { steps: 5 });
      const frames = frameScheduler();
      const channel = createRenderCoreExportChannel(mod, () => 1, frames);
      const controller = new AbortController();

      const pending = channel.exportNode('n', { scale: 1, format: 'png', signal: controller.signal });
      frames.pump(2);
      const stepsBeforeAbort = counts.steps;
      controller.abort();

      expect(errorOf(await pending).kind).toBe('cancelled');
      // The abort TAKES the job — that is render-core's only cancel, and it is
      // what stops an abandoned export pinning its offscreen surface.
      expect(counts.takes).toBe(1);
      // Any step still queued must not touch the core: the job slot may already
      // belong to somebody else.
      frames.pump();
      expect(counts.steps).toBe(stepsBeforeAbort);
    });

    it('hands each of two concurrent exports the bytes of the request it made', async () => {
      // BOTH live product callers are fire-and-forget (the Export row button, the
      // plugin `ExportPort`), and a plugin doing
      // `Promise.all(frames.map(f => f.exportAsync(...)))` has nothing serializing
      // it. render-core queues them, so both requests reach it at once; what this
      // side owes them is the ORDER — each take answers one request, oldest first,
      // and a driver that lost that order would swap two exports' files while
      // reporting success to both.
      const [FIRST_BYTES, SECOND_BYTES] = [FAKE_PNG, FAKE_JPG];
      const { mod, calls, counts } = mockModule(FAKE_PNG, {
        steps: 2,
        jobPayloads: [FIRST_BYTES, SECOND_BYTES],
      });
      const frames = frameScheduler();
      const channel = createRenderCoreExportChannel(mod, () => 1, frames);

      const first = channel.exportNode('a', { scale: 1, format: 'png' });
      const second = channel.exportNode('b', { scale: 2, format: 'png' });

      // Nothing is deferred here any more: the queue that decides which runs
      // first lives in render-core, so both requests are enqueued in this turn.
      expect(calls.map((call) => call.scale)).toEqual([1, 2]);

      frames.pump();
      expect([...okBytes(await first)]).toEqual(FIRST_BYTES);
      expect([...okBytes(await second)]).toEqual(SECOND_BYTES);
      // Two requests, two takes: exactly one answer each.
      expect(counts.takes).toBe(2);
    });

    it('cancels a waiting export without dropping the one being served', async () => {
      // A request can abort while it is still WAITING for its turn. Taking is
      // render-core's only cancel and it answers whichever request is being
      // served, so a waiting request that took would drop somebody else's job —
      // and then collect their bytes as its own.
      const [FIRST_BYTES, SECOND_BYTES] = [FAKE_PNG, FAKE_JPG];
      const { mod, counts } = mockModule(FAKE_PNG, {
        steps: 2,
        jobPayloads: [FIRST_BYTES, SECOND_BYTES],
      });
      const frames = frameScheduler();
      const channel = createRenderCoreExportChannel(mod, () => 1, frames);
      const controller = new AbortController();

      const first = channel.exportNode('a', { scale: 1, format: 'png' });
      const waiting = channel.exportNode('b', { scale: 2, format: 'png', signal: controller.signal });
      controller.abort();

      frames.pump();
      expect([...okBytes(await first)]).toEqual(FIRST_BYTES);
      expect(errorOf(await waiting).kind).toBe('cancelled');
      // Both turns are still collected — the cancelled one's bytes are discarded,
      // not left for the next request to mistake for its own.
      expect(counts.takes).toBe(2);
    });

    it('drops every outstanding export when the driver abandons, not just the one being served', async () => {
      // A teardown settles the whole queue. A request left waiting would await
      // forever: its driver has no frames left to reach its turn with.
      const { mod, counts } = mockModule(FAKE_PNG, { steps: 100 });
      const frames = frameScheduler();
      const channel = createRenderCoreExportChannel(mod, () => 1, frames);

      const first = channel.exportNode('a', { scale: 1, format: 'png' });
      const waiting = channel.exportNode('b', { scale: 2, format: 'png' });
      frames.pump(1);
      frames.abandonQueued();

      expect(errorOf(await first).kind).toBe('cancelled');
      expect(errorOf(await waiting).kind).toBe('cancelled');
      // One take per outstanding request — never the 200 steps the two bakes
      // would have cost.
      expect(counts.takes).toBe(2);
      expect(counts.steps).toBe(1);
    });

    it('discards the bytes when the interned id changed while the job was in flight', async () => {
      // The page-switch race is no longer native-only: a stepped wasm export
      // spans frames, so a page switch can re-seed the interned-id space
      // underneath it and the bytes may belong to a different node entirely.
      const { mod } = mockModule(FAKE_PNG, { steps: 2 });
      const frames = frameScheduler();
      let seen = 0;
      const channel = createRenderCoreExportChannel(mod, () => (seen++ === 0 ? 7 : 9), frames);

      const pending = channel.exportNode('n', { scale: 1, format: 'png' });
      frames.pump();

      const result = await pending;
      expect(errorOf(result).kind).toBe('failed');
      expect(detailOf(result)).toContain('page-switch race');
    });
  });

  describe('pdf', () => {
    it('routes a pdf request to the PDF FFI (id + contentsOnly) and returns ok bytes + empty report', async () => {
      const { mod, calls, pdfCalls, counts } = mockModule(FAKE_PNG, { pdfPayload: FAKE_PDF });
      const channel = createRenderCoreExportChannel(mod, () => 7, { scheduleStep: immediate });

      const result = await channel.exportNode('node-a', { scale: 1, format: 'pdf' });

      expect(result.ok).toBe(true);
      expect(Array.from(okBytes(result))).toEqual(FAKE_PDF);
      expect(result.ok && result.report.outcomes).toEqual([]);
      // The PDF FFI took only (id, contentsOnly) — NOT the raster export.
      expect(pdfCalls).toEqual([{ id: 7, contentsOnly: 1 }]);
      expect(calls).toEqual([]);
      // A vector page has nothing divisible to budget, so PDF never starts a job.
      expect(counts.steps).toBe(0);
    });

    it('passes contentsOnly=false across the PDF ABI', async () => {
      const { mod, pdfCalls } = mockModule(FAKE_PNG, { pdfPayload: FAKE_PDF });
      await createRenderCoreExportChannel(mod, () => 3, { scheduleStep: immediate }).exportNode('n', {
        scale: 1,
        format: 'pdf',
        contentsOnly: false,
      });
      expect(pdfCalls[0]!.contentsOnly).toBe(0);
    });

    it('fails (never-silent) when the PDF FFI produced an empty buffer', async () => {
      // len 0 → the emitter returned a hard PdfExportError (unknown / hidden / degenerate).
      const { mod } = mockModule(FAKE_PNG);
      const channel = createRenderCoreExportChannel(mod, () => 5, { scheduleStep: immediate });
      expect(errorOf(await channel.exportNode('n', { scale: 1, format: 'pdf' })).kind).toBe('failed');
    });

    it('fails (never-silent) for an unknown id without calling the PDF FFI', async () => {
      const { mod, pdfCalls } = mockModule(FAKE_PNG, { pdfPayload: FAKE_PDF });
      const channel = createRenderCoreExportChannel(mod, () => undefined, { scheduleStep: immediate });
      expect(errorOf(await channel.exportNode('gone', { scale: 1, format: 'pdf' })).kind).toBe('failed');
      expect(pdfCalls).toEqual([]);
    });

    it('fails (never throws) when the PDF FFI traps', async () => {
      const { mod } = mockModule(FAKE_PNG, { pdfPayload: FAKE_PDF });
      mod._export_node_pdf = () => {
        throw new Error('wasm abort');
      };
      const channel = createRenderCoreExportChannel(mod, () => 5, { scheduleStep: immediate });
      expect(errorOf(await channel.exportNode('n', { scale: 1, format: 'pdf' })).kind).toBe('failed');
    });
  });

  describe('resource ceilings', () => {
    it('rejects an over-pixel-budget export as resource-limit(pixels) WITHOUT calling wasm', async () => {
      const { mod, calls } = mockModule(FAKE_PNG);
      const channel = createRenderCoreExportChannel(mod, () => 7, { scheduleStep: immediate });
      // device px = (100·2)·(40·2) = 16000 > 10000 → pixel ceiling BEFORE allocation.
      const error = errorOf(
        await channel.exportNode('n', {
          scale: 2,
          format: 'png',
          bounds: { width: 100, height: 40 },
          limits: { maxPixels: 10_000 },
        }),
      );
      expect(error).toMatchObject({ kind: 'resource-limit', limit: 'pixels' });
      // The whole point: the ceiling is checked BEFORE any allocation.
      expect(calls).toEqual([]);
    });

    it('allows an export within the pixel budget (calls wasm)', async () => {
      const { mod, calls } = mockModule(FAKE_PNG);
      const channel = createRenderCoreExportChannel(mod, () => 7, { scheduleStep: immediate });
      const result = await channel.exportNode('n', {
        scale: 2,
        format: 'png',
        bounds: { width: 100, height: 40 },
        limits: { maxPixels: 20_000 },
      });
      expect(result.ok).toBe(true);
      expect(calls).toHaveLength(1);
    });

    it('rejects an over-byte-budget encoded output as resource-limit(bytes) (post-bake)', async () => {
      const { mod } = mockModule(FAKE_PNG); // 11 bytes
      const channel = createRenderCoreExportChannel(mod, () => 7, { scheduleStep: immediate });
      const error = errorOf(
        await channel.exportNode('n', { scale: 1, format: 'png', limits: { maxBytes: 4 } }),
      );
      expect(error).toMatchObject({ kind: 'resource-limit', limit: 'bytes' });
    });

    it('allows an encoded output within the byte budget', async () => {
      const { mod } = mockModule(FAKE_PNG);
      const channel = createRenderCoreExportChannel(mod, () => 7, { scheduleStep: immediate });
      const result = await channel.exportNode('n', { scale: 1, format: 'png', limits: { maxBytes: 100 } });
      expect(result.ok).toBe(true);
    });

    it('rejects an over-byte-budget region output as resource-limit(bytes)', async () => {
      const { mod } = mockModule(FAKE_PNG); // 11 bytes
      const channel = createRenderCoreExportChannel(mod, () => 1, { scheduleStep: immediate });
      const error = errorOf(await channel.exportRegion({ ...REGION_OPTIONS, limits: { maxBytes: 4 } }));
      expect(error).toMatchObject({ kind: 'resource-limit', limit: 'bytes' });
    });
  });

  describe('cancellation', () => {
    it('returns cancelled for an already-aborted signal WITHOUT rendering', async () => {
      const { mod, calls } = mockModule(FAKE_PNG);
      const channel = createRenderCoreExportChannel(mod, () => 7, { scheduleStep: immediate });
      const controller = new AbortController();
      controller.abort();
      const error = errorOf(
        await channel.exportNode('n', { scale: 1, format: 'png', signal: controller.signal }),
      );
      expect(error.kind).toBe('cancelled');
      expect(calls).toEqual([]);
    });
  });
});

describe('createStubExportChannel', () => {
  it('always fails (export unavailable), never a silent null', async () => {
    const channel = createStubExportChannel();
    expect(errorOf(await channel.exportNode('any', { scale: 2, format: 'png' })).kind).toBe('failed');
    expect(errorOf(await channel.exportRegion(REGION_OPTIONS)).kind).toBe('failed');
  });
});

describe('createAsyncRenderCoreExportChannel', () => {
  function mockAsyncHost(payload: number[] | null, pdfPayload: number[] | null = null): {
    host: RenderCoreAsyncExport;
    calls: { id: number; scale: number; format: number; quality: number; contentsOnly: boolean }[];
    pdfCalls: { id: number; contentsOnly: boolean }[];
  } {
    const calls: { id: number; scale: number; format: number; quality: number; contentsOnly: boolean }[] = [];
    const pdfCalls: { id: number; contentsOnly: boolean }[] = [];
    const host: RenderCoreAsyncExport = {
      exportNode: (id, scale, format, quality, contentsOnly) => {
        calls.push({ id, scale, format, quality, contentsOnly });
        return Promise.resolve(payload ? Uint8Array.from(payload) : null);
      },
      exportNodePdf: (id, contentsOnly) => {
        pdfCalls.push({ id, contentsOnly });
        return Promise.resolve(pdfPayload ? Uint8Array.from(pdfPayload) : null);
      },
      exportRegion: () => Promise.resolve(payload ? Uint8Array.from(payload) : null),
    };
    return { host, calls, pdfCalls };
  }

  /** A host whose reply is controlled by the test — resolve it manually to model an
   *  in-flight IPC round-trip that a signal / timeout can race. */
  function deferredHost(): {
    host: RenderCoreAsyncExport;
    resolve: (bytes: Uint8Array | null) => void;
    calls: number;
  } {
    let resolveFn: (bytes: Uint8Array | null) => void = () => {};
    const pending = new Promise<Uint8Array | null>((resolve) => {
      resolveFn = resolve;
    });
    let calls = 0;
    const host: RenderCoreAsyncExport = {
      exportNode: () => {
        calls += 1;
        return pending;
      },
      exportNodePdf: () => {
        calls += 1;
        return pending;
      },
      exportRegion: () => new Promise<Uint8Array | null>(() => {}),
    };
    return { host, resolve: (bytes) => resolveFn(bytes), get calls() { return calls; } };
  }

  it('resolves the interned id + PNG code + default quality and returns ok bytes + empty report', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);

    const result = await channel.exportNode('node-a', { scale: 2, format: 'png' });

    expect(Array.from(okBytes(result))).toEqual(FAKE_PNG);
    expect(result.ok && result.report.outcomes).toEqual([]);
    expect(calls).toEqual([
      { id: 7, scale: 2, format: EXPORT_FORMAT_CODE.png, quality: DEFAULT_JPEG_QUALITY, contentsOnly: true },
    ]);
  });

  it('maps the jpg format code and passes an explicit quality', async () => {
    const { host, calls } = mockAsyncHost(FAKE_JPG);
    const channel = createAsyncRenderCoreExportChannel(host, () => 3);

    await channel.exportNode('node-b', { scale: 1, format: 'jpg', quality: 80 });

    expect(calls[0]).toEqual({ id: 3, scale: 1, format: EXPORT_FORMAT_CODE.jpg, quality: 80, contentsOnly: true });
  });

  it('passes contentsOnly=false across the native async seam', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    await createAsyncRenderCoreExportChannel(host, () => 3).exportNode('node-b', {
      scale: 1,
      format: 'png',
      contentsOnly: false,
    });
    expect(calls[0]!.contentsOnly).toBe(false);
  });

  it('routes a pdf request to the native exportNodePdf (id + contentsOnly), returns ok bytes + empty report', async () => {
    const { host, calls, pdfCalls } = mockAsyncHost(FAKE_PNG, FAKE_PDF);
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);

    const result = await channel.exportNode('node-a', { scale: 1, format: 'pdf' });

    expect(Array.from(okBytes(result))).toEqual(FAKE_PDF);
    expect(result.ok && result.report.outcomes).toEqual([]);
    expect(pdfCalls).toEqual([{ id: 7, contentsOnly: true }]);
    // The raster IPC was NOT taken for a pdf request.
    expect(calls).toEqual([]);
  });

  it('passes contentsOnly=false to the native PDF seam', async () => {
    const { host, pdfCalls } = mockAsyncHost(FAKE_PNG, FAKE_PDF);
    await createAsyncRenderCoreExportChannel(host, () => 3).exportNode('n', {
      scale: 1,
      format: 'pdf',
      contentsOnly: false,
    });
    expect(pdfCalls[0]!.contentsOnly).toBe(false);
  });

  it('pdf fails for an empty buffer from the native host (never-silent)', async () => {
    const { host } = mockAsyncHost(FAKE_PNG, null); // pdf reply is null
    const channel = createAsyncRenderCoreExportChannel(host, () => 1);
    expect(errorOf(await channel.exportNode('n', { scale: 1, format: 'pdf' })).kind).toBe('failed');
  });

  it('fails for an un-interned id WITHOUT calling the host (never-silent)', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    const channel = createAsyncRenderCoreExportChannel(host, () => undefined);

    expect(errorOf(await channel.exportNode('gone', { scale: 2, format: 'png' })).kind).toBe('failed');
    expect(calls).toEqual([]);
  });

  it('fails for a non-positive scale without calling the host', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    const channel = createAsyncRenderCoreExportChannel(host, () => 1);

    expect(errorOf(await channel.exportNode('n', { scale: 0, format: 'png' })).kind).toBe('failed');
    expect(errorOf(await channel.exportNode('n', { scale: -1, format: 'png' })).kind).toBe('failed');
    expect(calls).toEqual([]);
  });

  it('fails for an empty buffer from the host', async () => {
    const { host } = mockAsyncHost([]);
    const channel = createAsyncRenderCoreExportChannel(host, () => 1);
    expect(errorOf(await channel.exportNode('n', { scale: 1, format: 'png' })).kind).toBe('failed');
  });

  it('fails (NEVER throws) when the host rejects — a dead native host', async () => {
    const host: RenderCoreAsyncExport = {
      exportNode: () => Promise.reject(new Error('host dead')),
      exportNodePdf: () => Promise.reject(new Error('host dead')),
      exportRegion: () => Promise.reject(new Error('host dead')),
    };
    const channel = createAsyncRenderCoreExportChannel(host, () => 1);
    const result = await channel.exportNode('n', { scale: 1, format: 'png' });
    expect(errorOf(result).kind).toBe('failed');
  });

  it('discards the export (fails) when the interned id changed during the round-trip (page-switch race)', async () => {
    const { host } = mockAsyncHost(FAKE_PNG);
    // idResolver returns 7 pre-await, then 9 on the post-await re-check — a page
    // switch re-interned the node mid-IPC-round-trip, so the bytes (which may
    // belong to a different node in the new mirror) are discarded.
    let seen = 0;
    const idResolver = () => (seen++ === 0 ? 7 : 9);
    const channel = createAsyncRenderCoreExportChannel(host, idResolver);
    expect(errorOf(await channel.exportNode('n', { scale: 1, format: 'png' })).kind).toBe('failed');
  });

  it('rejects an over-pixel-budget export as resource-limit(pixels) WITHOUT calling the host', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);
    const error = errorOf(
      await channel.exportNode('n', {
        scale: 2,
        format: 'png',
        bounds: { width: 100, height: 40 },
        limits: { maxPixels: 10_000 },
      }),
    );
    expect(error).toMatchObject({ kind: 'resource-limit', limit: 'pixels' });
    expect(calls).toEqual([]);
  });

  it('returns cancelled for an already-aborted signal WITHOUT calling the host', async () => {
    const { host, calls } = mockAsyncHost(FAKE_PNG);
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);
    const controller = new AbortController();
    controller.abort();
    const error = errorOf(
      await channel.exportNode('n', { scale: 1, format: 'png', signal: controller.signal }),
    );
    expect(error.kind).toBe('cancelled');
    expect(calls).toEqual([]);
  });

  it('resolves cancelled when the signal fires WHILE the host round-trip is in flight', async () => {
    const { host } = deferredHost(); // never resolves on its own
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);
    const controller = new AbortController();
    const pending = channel.exportNode('n', { scale: 1, format: 'png', signal: controller.signal });
    // Abort mid-flight: the race with the (still-pending) host reply resolves cancelled.
    controller.abort();
    const error = errorOf(await pending);
    expect(error.kind).toBe('cancelled');
  });

  it('resolves resource-limit(time) when maxMs elapses before the host replies', async () => {
    const { host } = deferredHost(); // never resolves → the timeout wins the race
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);
    const error = errorOf(
      await channel.exportNode('n', { scale: 1, format: 'png', limits: { maxMs: 5 } }),
    );
    expect(error).toMatchObject({ kind: 'resource-limit', limit: 'time' });
  });

  it('over-byte-budget encoded output resolves resource-limit(bytes)', async () => {
    const { host } = mockAsyncHost(FAKE_PNG); // 11 bytes
    const channel = createAsyncRenderCoreExportChannel(host, () => 7);
    const error = errorOf(
      await channel.exportNode('n', { scale: 1, format: 'png', limits: { maxBytes: 4 } }),
    );
    expect(error).toMatchObject({ kind: 'resource-limit', limit: 'bytes' });
  });
});
