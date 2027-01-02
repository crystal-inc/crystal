import { describe, expect, it, vi } from 'vitest';
import type { ExportError, ExportResult } from '@repo/engine/export';
import { createExportChannel } from '../../../../src/render-core/readback/export/createExportChannel';
import { NativeExportTransport } from '../../../../src/render-core/readback/export/native/NativeExportTransport';
import type {
  ExportRequest,
  ExportTicket,
  ExportTransport,
  TransportOutcome,
} from '../../../../src/render-core/readback/export/ExportTransport';
import type { ExportNodeOptions } from '../../../../src/render-core/readback/export/types';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
const FINITE_F32_NEAR_MAX = 3e38;
const REGION = {
  viewport: { x: 2, y: 3, scale: 1.5 },
  width: 20,
  height: 10,
  dpr: 2,
  background: 0xfafafa,
};

function errorOf(result: ExportResult): ExportError {
  if (result.ok) throw new Error('expected error result');
  return result.error;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

function fakeTransport(outcome: TransportOutcome | Promise<TransportOutcome>) {
  const requests: ExportRequest[] = [];
  let cancellations = 0;
  const transport: ExportTransport = {
    submit(request): ExportTicket {
      requests.push(request);
      return {
        id: 41,
        result: Promise.resolve(outcome),
        cancel: () => {
          cancellations += 1;
        },
      };
    },
    dispose() {},
  };
  return {
    transport,
    requests,
    get cancellations() {
      return cancellations;
    },
  };
}

describe('createExportChannel', () => {
  it("names the scene nodes a node export's report attributes losses to, through the source's own generation", async () => {
    const reportJson = JSON.stringify([
      { code: 'effect-rasterization-failed', status: 'omitted', node: 8 },
      { code: 'effect-rasterization-failed', status: 'omitted', node: 99 },
    ]);
    const fake = fakeTransport({ kind: 'completed', bytes: PNG, reportJson });
    const nodeIdsOf = vi.fn(
      (wireIds: ReadonlySet<number>) =>
        new Map(
          [...wireIds]
            .filter((id) => id === 8)
            .map((id) => [id, 'shadowed-card']),
        ),
    );
    const channel = createExportChannel(fake.transport, () => ({
      id: 7,
      generation: 'doc-a',
      nodeIdsOf,
    }));

    const result = await channel.exportNode('root', {
      scale: 1,
      format: 'pdf',
      contentsOnly: true,
    });

    expect(result).toMatchObject({ ok: true, bytes: PNG });
    expect(result.report.outcomes.map((outcome) => outcome.nodeId)).toEqual([
      'shadowed-card',
      '99',
    ]);
    // One reverse lookup per export, for exactly the ids the report names.
    expect(nodeIdsOf).toHaveBeenCalledOnce();
    expect([...nodeIdsOf.mock.calls[0]![0]]).toEqual([8, 99]);
  });

  it('exports ordered roots in one job and preserves the selected union geometry', async () => {
    const geometry = {
      deviceLeft: -1,
      deviceTop: 3,
      deviceWidth: 21,
      deviceHeight: 10,
    };
    const fake = fakeTransport({ kind: 'completed', bytes: PNG, geometry });
    const channel = createExportChannel(fake.transport, (id) => ({
      id: id === 'left' ? 7 : 11,
      generation: 'doc-a',
    }));
    const result = await channel.exportSelection(['right', 'left'], {
      scale: 1.25,
      format: 'jpg',
      quality: 81.6,
      contentsOnly: false,
    });
    expect(result).toMatchObject({ ok: true, bytes: PNG, geometry });
    expect(fake.requests).toEqual([
      {
        kind: 'selection',
        nodeIds: [11, 7],
        scale: 1.25,
        format: 1,
        quality: 82,
        contentsOnly: false,
      },
    ]);
  });

  it('validates selection roots and pixel ceilings before transport and bytes after it', async () => {
    const fake = fakeTransport({ kind: 'completed', bytes: PNG });
    const channel = createExportChannel(fake.transport, () => ({
      id: 1,
      generation: 'a',
    }));
    for (const roots of [
      [],
      ['same', 'same'],
      Array.from({ length: 33 }, (_, index) => `root-${index}`),
    ]) {
      expect(
        errorOf(
          await channel.exportSelection(roots, { scale: 1, format: 'png' }),
        ).kind,
      ).toBe('failed');
      expect(fake.requests).toEqual([]);
    }
    expect(
      errorOf(
        await channel.exportSelection(['root'], {
          scale: 2,
          format: 'png',
          bounds: { width: 10, height: 10 },
          limits: { maxPixels: 399 },
        }),
      ),
    ).toMatchObject({ kind: 'resource-limit', limit: 'pixels' });
    expect(
      errorOf(
        await channel.exportSelection(['root'], {
          scale: 1,
          format: 'jpg',
          bounds: { width: 10, height: 65_536 },
        }),
      ),
    ).toMatchObject({ kind: 'resource-limit', limit: 'sides' });
    expect(fake.requests).toEqual([]);
    expect(
      errorOf(
        await channel.exportSelection(['root'], {
          scale: 1,
          format: 'png',
          limits: { maxBytes: 3 },
        }),
      ),
    ).toMatchObject({ kind: 'resource-limit', limit: 'bytes' });
    expect(fake.requests).toHaveLength(1);
  });

  it('prepares the scene once and refuses selection admission when any root changed', async () => {
    const ready = deferred<void>();
    const prepare = vi.fn(() => ready.promise);
    const fake = fakeTransport({ kind: 'completed', bytes: PNG });
    let secondGeneration = 'a';
    const channel = createExportChannel(
      fake.transport,
      (id) => ({
        id: id === 'first' ? 1 : 2,
        generation: id === 'first' ? 'a' : secondGeneration,
      }),
      prepare,
    );
    const roots = ['first', 'second'];
    const pending = channel.exportSelection(roots, { scale: 1, format: 'png' });
    roots[1] = 'first';
    secondGeneration = 'b';
    ready.resolve();
    expect(errorOf(await pending).kind).toBe('failed');
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledWith(expect.any(AbortSignal));
    expect(fake.requests).toEqual([]);
  });

  it('refuses selected bytes when any root was retired during export', async () => {
    const ready = deferred<TransportOutcome>();
    const fake = fakeTransport(ready.promise);
    let second = 2;
    const channel = createExportChannel(fake.transport, (id) => ({
      id: id === 'first' ? 1 : second,
      generation: 'a',
    }));
    const pending = channel.exportSelection(['first', 'second'], {
      scale: 1,
      format: 'png',
    });
    second = 3;
    ready.resolve({ kind: 'completed', bytes: PNG });
    expect(errorOf(await pending)).toMatchObject({
      kind: 'failed',
      detail: expect.stringContaining('page-switch race'),
    });
  });

  it('rechecks every selected root after native transport preparation', async () => {
    const ready = deferred<void>();
    const orderedInvoke = vi.fn().mockResolvedValue(7);
    const invoke = vi.fn().mockResolvedValue({ kind: 'completed', bytes: PNG });
    const transport = new NativeExportTransport({
      orderedInvoke,
      invoke,
      prepare: () => ready.promise,
    });
    let generation = 'a';
    const channel = createExportChannel(transport, () => ({
      id: 1,
      generation,
    }));
    const pending = channel.exportSelection(['root'], {
      scale: 1,
      format: 'png',
    });
    generation = 'b';
    ready.resolve();
    expect(errorOf(await pending).kind).toBe('failed');
    expect(orderedInvoke).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it('cancels an addressed selection exactly once', async () => {
    const ready = deferred<TransportOutcome>();
    const fake = fakeTransport(ready.promise);
    const channel = createExportChannel(fake.transport, () => ({
      id: 1,
      generation: 'a',
    }));
    const controller = new AbortController();
    const pending = channel.exportSelection(['root'], {
      scale: 1,
      format: 'png',
      signal: controller.signal,
    });
    controller.abort();
    channel.dispose();
    expect(errorOf(await pending).kind).toBe('cancelled');
    expect(fake.cancellations).toBe(1);
    ready.resolve({ kind: 'completed', bytes: PNG });
  });

  it('keeps cancellation responsive during preparation and never submits late work', async () => {
    const ready = deferred<void>();
    const fake = fakeTransport({ kind: 'completed', bytes: PNG });
    const controller = new AbortController();
    const channel = createExportChannel(
      fake.transport,
      () => ({ id: 7, generation: 'a' }),
      () => ready.promise,
    );
    const pending = channel.exportNode('image', {
      format: 'png',
      scale: 1,
      signal: controller.signal,
    });
    controller.abort();
    expect(errorOf(await pending).kind).toBe('cancelled');
    ready.resolve();
    await Promise.resolve();
    expect(fake.requests).toEqual([]);
  });

  it('settles disposal during preparation without accepting a late snapshot', async () => {
    const ready = deferred<void>();
    const fake = fakeTransport({ kind: 'completed', bytes: PNG });
    const channel = createExportChannel(
      fake.transport,
      () => ({ id: 7, generation: 'a' }),
      () => ready.promise,
    );
    const pending = channel.exportRegion(REGION);
    channel.dispose();
    expect(errorOf(await pending).kind).toBe('cancelled');
    ready.resolve();
    await Promise.resolve();
    expect(fake.requests).toEqual([]);
  });

  it('includes preparation in the export time ceiling', async () => {
    vi.useFakeTimers();
    try {
      const ready = deferred<void>();
      const fake = fakeTransport({ kind: 'completed', bytes: PNG });
      const channel = createExportChannel(
        fake.transport,
        () => ({ id: 7, generation: 'a' }),
        () => ready.promise,
      );
      const pending = channel.exportNode('image', {
        format: 'png',
        scale: 1,
        limits: { maxMs: 5 },
      });
      await vi.advanceTimersByTimeAsync(5);
      expect(errorOf(await pending)).toMatchObject({
        kind: 'resource-limit',
        limit: 'time',
      });
      ready.resolve();
      await Promise.resolve();
      expect(fake.requests).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects preparation failure without submitting a placeholder snapshot', async () => {
    const fake = fakeTransport({ kind: 'completed', bytes: PNG });
    const channel = createExportChannel(
      fake.transport,
      () => ({ id: 7, generation: 'a' }),
      async () => {
        throw new Error('required image unavailable');
      },
    );
    expect(
      errorOf(await channel.exportNode('image', { format: 'png', scale: 1 })),
    ).toMatchObject({
      kind: 'failed',
      detail: expect.stringContaining('required image unavailable'),
    });
    expect(fake.requests).toEqual([]);
  });

  it('rejects source replacement during preparation before transport acceptance', async () => {
    const ready = deferred<void>();
    const fake = fakeTransport({ kind: 'completed', bytes: PNG });
    let generation = 'a';
    const channel = createExportChannel(
      fake.transport,
      () => ({ id: 7, generation }),
      () => ready.promise,
    );
    const pending = channel.exportNode('image', { format: 'png', scale: 1 });
    generation = 'b';
    ready.resolve();
    expect(errorOf(await pending).kind).toBe('failed');
    expect(fake.requests).toEqual([]);
  });

  it('keeps synchronous PDF options outside the resumable cancellation contract', () => {
    const pdf: ExportNodeOptions = {
      scale: 1,
      format: 'pdf',
      contentsOnly: true,
      limits: { maxBytes: 1024 },
    };
    const signal = new AbortController().signal;

    // @ts-expect-error synchronous PDF cannot observe an AbortSignal while its wasm call blocks
    const cancellablePdf: ExportNodeOptions = { ...pdf, signal };
    const timedPdf: ExportNodeOptions = {
      ...pdf,
      limits: {
        // @ts-expect-error maxMs is only guaranteed by resumable raster exports
        maxMs: 5,
      },
    };

    expect(pdf.limits).toEqual({ maxBytes: 1024 });
    void cancellablePdf;
    void timedPdf;
  });

  it('submits resolved JPEG and PDF requests after rejecting invalid node inputs', async () => {
    const fake = fakeTransport({ kind: 'completed', bytes: PNG });
    const resolveSource = (id: string) =>
      id === 'node-a' ? { id: 7, generation: 'doc-a' } : undefined;
    const channel = createExportChannel(fake.transport, resolveSource);

    for (const scale of [0, Number.POSITIVE_INFINITY]) {
      expect(
        errorOf(await channel.exportNode('node-a', { scale, format: 'png' }))
          .kind,
      ).toBe('failed');
      expect(fake.requests).toEqual([]);
    }
    expect(
      errorOf(await channel.exportNode('gone', { scale: 1, format: 'png' }))
        .kind,
    ).toBe('failed');
    expect(fake.requests).toEqual([]);

    const controller = new AbortController();
    controller.abort();
    expect(
      errorOf(
        await channel.exportNode('node-a', {
          scale: 1,
          format: 'png',
          signal: controller.signal,
        }),
      ).kind,
    ).toBe('cancelled');
    expect(fake.requests).toEqual([]);

    const raster = await channel.exportNode('node-a', {
      scale: 2,
      format: 'jpg',
      quality: 81.6,
    });
    expect(raster.ok && [...raster.bytes]).toEqual([...PNG]);
    expect(fake.requests).toEqual([
      {
        kind: 'node',
        nodeId: 7,
        scale: 2,
        format: 1,
        quality: 82,
        contentsOnly: true,
      },
    ]);
    const pdf = await channel.exportNode('node-a', {
      scale: 1,
      format: 'pdf',
      contentsOnly: false,
    });
    expect(pdf).toMatchObject({ ok: true, bytes: PNG });
    expect(fake.requests).toHaveLength(2);
    expect(fake.requests[1]).toEqual({
      kind: 'pdf',
      nodeId: 7,
      contentsOnly: false,
    });
  });

  it('asks for raw RGBA at a program time and returns the pixel geometry', async () => {
    const geometry = {
      deviceLeft: 0,
      deviceTop: 0,
      deviceWidth: 2,
      deviceHeight: 1,
    };
    const raw = Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 255]);
    const fake = fakeTransport({ kind: 'completed', bytes: raw, geometry });
    const channel = createExportChannel(fake.transport, () => ({
      id: 7,
      generation: 'doc-a',
    }));

    const result = await channel.exportNode('node-a', {
      scale: 1,
      format: 'rgba',
      time: 1.5,
    });

    // Raw pixels: bytes are w*h*4 and the size rides in `geometry`.
    expect(result).toMatchObject({ ok: true, bytes: raw, geometry });
    expect(fake.requests).toEqual([
      {
        kind: 'node',
        nodeId: 7,
        scale: 1,
        format: 2,
        quality: 90,
        contentsOnly: true,
        timeS: 1.5,
      },
    ]);
  });

  it('refuses a selection export at a time or as raw pixels instead of dropping them', async () => {
    const fake = fakeTransport({ kind: 'completed', bytes: PNG });
    const channel = createExportChannel(fake.transport, () => ({
      id: 1,
      generation: 'a',
    }));
    expect(
      errorOf(
        await channel.exportSelection(['a'], { scale: 1, format: 'rgba' }),
      ).kind,
    ).toBe('failed');
    expect(
      errorOf(
        await channel.exportSelection(['a'], {
          scale: 1,
          format: 'png',
          time: 1,
        }),
      ).kind,
    ).toBe('failed');
    expect(fake.requests).toEqual([]);
  });

  it('enforces the pixel ceiling before transport submission', async () => {
    const fake = fakeTransport({ kind: 'completed', bytes: PNG });
    const channel = createExportChannel(fake.transport, () => ({
      id: 7,
      generation: 'doc-a',
    }));

    const error = errorOf(
      await channel.exportNode('node-a', {
        scale: 2,
        format: 'png',
        bounds: { width: 100, height: 40 },
        limits: { maxPixels: 10_000 },
      }),
    );

    expect(error).toMatchObject({ kind: 'resource-limit', limit: 'pixels' });
    expect(fake.requests).toEqual([]);
  });

  it('rejects each overflowing region field before admitting a valid region', async () => {
    const fake = fakeTransport({ kind: 'completed', bytes: PNG });
    const resolveSource = vi.fn(() => undefined);
    const channel = createExportChannel(fake.transport, resolveSource);
    const overflowingRegions = [
      [
        'scale',
        {
          ...REGION,
          viewport: { ...REGION.viewport, scale: FINITE_F32_NEAR_MAX },
        },
      ],
      [
        'viewport x',
        { ...REGION, viewport: { ...REGION.viewport, x: FINITE_F32_NEAR_MAX } },
      ],
      [
        'viewport y',
        { ...REGION, viewport: { ...REGION.viewport, y: FINITE_F32_NEAR_MAX } },
      ],
      ['width', { ...REGION, width: FINITE_F32_NEAR_MAX }],
      ['height', { ...REGION, height: FINITE_F32_NEAR_MAX }],
    ] as const;
    for (const [field, region] of overflowingRegions) {
      expect(errorOf(await channel.exportRegion(region)).kind, field).toBe(
        'failed',
      );
      expect(fake.requests, field).toEqual([]);
    }

    expect(await channel.exportRegion(REGION)).toMatchObject({
      ok: true,
      bytes: PNG,
    });
    expect(fake.requests).toEqual([
      {
        kind: 'region',
        viewportX: 2,
        viewportY: 3,
        scale: 1.5,
        width: 20,
        height: 10,
        dpr: 2,
        background: 0xfafafa,
      },
    ]);
    expect(resolveSource).not.toHaveBeenCalled();
  });

  it('maps successive transport outcomes and still accepts a later successful export', async () => {
    const cases = [
      [{ kind: 'rejected' }, { kind: 'failed' }],
      [{ kind: 'cancelled' }, { kind: 'cancelled' }],
      [
        { kind: 'failed', detail: 'encoder stopped' },
        { kind: 'failed', detail: 'encoder stopped' },
      ],
      [
        { kind: 'resource-limit', limit: 'scene', detail: 'scene walk limit' },
        { kind: 'resource-limit', limit: 'scene', detail: 'scene walk limit' },
      ],
    ] as const;
    let nextId = 0;
    let outcome: TransportOutcome = { kind: 'rejected' };
    const transport: ExportTransport = {
      submit: vi.fn(() => ({
        id: ++nextId,
        result: Promise.resolve(outcome),
        cancel() {},
      })),
      dispose() {},
    };
    const channel = createExportChannel(transport, () => ({
      id: 7,
      generation: 'doc-a',
    }));
    for (const [index, [reply, expected]] of cases.entries()) {
      outcome = reply;
      const result = await channel.exportNode('node-a', {
        scale: 1,
        format: 'png',
      });
      expect(errorOf(result), reply.kind).toMatchObject(expected);
      expect(transport.submit).toHaveBeenCalledTimes(index + 1);
    }
    outcome = { kind: 'completed', bytes: PNG };
    expect(
      await channel.exportNode('node-a', { scale: 1, format: 'png' }),
    ).toMatchObject({
      ok: true,
      bytes: PNG,
    });
    expect(transport.submit).toHaveBeenCalledTimes(cases.length + 1);
  });

  it('enforces the encoded byte ceiling after node and region transport completion', async () => {
    const fake = fakeTransport({ kind: 'completed', bytes: PNG });
    const resolveSource = vi.fn((id: string) =>
      id === 'node-a' ? { id: 7, generation: 'doc-a' } : undefined,
    );
    const channel = createExportChannel(fake.transport, resolveSource);

    const nodeError = errorOf(
      await channel.exportNode('node-a', {
        scale: 1,
        format: 'png',
        limits: { maxBytes: 2 },
      }),
    );
    expect(nodeError).toMatchObject({
      kind: 'resource-limit',
      limit: 'bytes',
      fileBytes: true,
    });
    expect(fake.requests.map((request) => request.kind)).toEqual(['node']);
    resolveSource.mockClear();

    const regionError = errorOf(
      await channel.exportRegion({
        ...REGION,
        limits: { maxBytes: 2 },
      }),
    );
    expect(regionError).toMatchObject({
      kind: 'resource-limit',
      limit: 'bytes',
    });
    expect(fake.requests.map((request) => request.kind)).toEqual([
      'node',
      'region',
    ]);
    expect(resolveSource).not.toHaveBeenCalled();
  });

  it('maps a synchronous transport submission failure without throwing', async () => {
    const transport: ExportTransport = {
      submit() {
        throw new Error('host unavailable');
      },
      dispose() {},
    };
    const channel = createExportChannel(transport, () => ({
      id: 7,
      generation: 'doc-a',
    }));

    expect(
      errorOf(await channel.exportNode('node-a', { scale: 1, format: 'png' })),
    ).toMatchObject({
      kind: 'failed',
      detail: expect.stringContaining('host unavailable'),
    });
  });

  it('rejects completion when the numeric node id changed', async () => {
    const work = deferred<TransportOutcome>();
    const fake = fakeTransport(work.promise);
    let source = { id: 7, generation: 'doc-a' };
    const channel = createExportChannel(fake.transport, () => source);
    const pending = channel.exportNode('node-a', { scale: 1, format: 'png' });

    source = { id: 9, generation: 'doc-a' };
    work.resolve({ kind: 'completed', bytes: PNG });

    expect(errorOf(await pending).kind).toBe('failed');
  });

  it('rejects same-number completion from a replaced source generation', async () => {
    const work = deferred<TransportOutcome>();
    const fake = fakeTransport(work.promise);
    let source = { id: 7, generation: 'doc-a' };
    const channel = createExportChannel(fake.transport, () => source);
    const pending = channel.exportNode('node-a', { scale: 1, format: 'png' });

    source = { id: 7, generation: 'doc-b' };
    work.resolve({ kind: 'completed', bytes: PNG });

    expect(errorOf(await pending).kind).toBe('failed');
  });

  it('cancels exactly once when abort and timeout compete', async () => {
    vi.useFakeTimers();
    try {
      const work = deferred<TransportOutcome>();
      const fake = fakeTransport(work.promise);
      const channel = createExportChannel(fake.transport, () => ({
        id: 7,
        generation: 'doc-a',
      }));
      const controller = new AbortController();
      const pending = channel.exportNode('node-a', {
        scale: 1,
        format: 'png',
        signal: controller.signal,
        limits: { maxMs: 5 },
      });

      controller.abort();
      await vi.advanceTimersByTimeAsync(5);

      expect(errorOf(await pending).kind).toBe('cancelled');
      expect(fake.cancellations).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('observes an abort that races transport submission', async () => {
    const work = deferred<TransportOutcome>();
    const controller = new AbortController();
    let cancellations = 0;
    const transport: ExportTransport = {
      submit: () => {
        controller.abort();
        return {
          id: 41,
          result: work.promise,
          cancel: () => {
            cancellations += 1;
          },
        };
      },
      dispose() {},
    };
    const channel = createExportChannel(transport, () => ({
      id: 7,
      generation: 'doc-a',
    }));

    const result = await channel.exportNode('node-a', {
      scale: 1,
      format: 'png',
      signal: controller.signal,
    });

    expect(errorOf(result).kind).toBe('cancelled');
    expect(cancellations).toBe(1);
  });

  it('gives each queued raster its own turn without delaying cancellation', async () => {
    vi.useFakeTimers();
    try {
      const first = deferred<TransportOutcome>();
      const second = deferred<TransportOutcome>();
      const waiting = deferred<TransportOutcome>();
      const requests = [first, waiting, second];
      const cancel = vi.fn();
      const channel = createExportChannel(
        {
          submit: () => ({
            id: requests.length,
            result: requests.shift()!.promise,
            cancel,
          }),
          dispose() {},
        },
        () => ({ id: 7, generation: 'a' }),
      );
      const large = channel.exportRegion({ ...REGION, limits: { maxMs: 100 } });
      const controller = new AbortController();
      const aborted = channel.exportSelection(['root'], {
        scale: 1,
        format: 'png',
        signal: controller.signal,
        limits: { maxMs: 5 },
      });
      const small = channel.exportNode('image', {
        scale: 1,
        format: 'png',
        limits: { maxMs: 5 },
      });
      expect(requests).toHaveLength(0);
      controller.abort();
      expect(errorOf(await aborted).kind).toBe('cancelled');
      await vi.advanceTimersByTimeAsync(50);
      expect(cancel).toHaveBeenCalledTimes(1);
      first.resolve({ kind: 'completed', bytes: PNG });
      expect((await large).ok).toBe(true);
      await vi.advanceTimersByTimeAsync(4);
      second.resolve({ kind: 'completed', bytes: PNG });
      expect((await small).ok).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts the next timeout after a failed turn and settles waiting work on close', async () => {
    vi.useFakeTimers();
    try {
      const first = deferred<TransportOutcome>();
      const waiting = deferred<TransportOutcome>();
      const fake = fakeTransport(waiting.promise);
      const channel = createExportChannel(
        {
          ...fake.transport,
          submit: vi.fn(fake.transport.submit).mockReturnValueOnce({
            id: 1,
            result: first.promise,
            cancel() {},
          }),
        },
        () => ({ id: 7, generation: 'a' }),
      );
      const active = channel.exportRegion(REGION);
      const next = channel.exportRegion({ ...REGION, limits: { maxMs: 5 } });
      const last = channel.exportRegion({ ...REGION, limits: { maxMs: 5 } });
      await vi.advanceTimersByTimeAsync(20);
      expect(fake.cancellations).toBe(0);
      first.resolve({ kind: 'failed', detail: 'readback failed' });
      expect(errorOf(await active).kind).toBe('failed');
      await vi.advanceTimersByTimeAsync(5);
      expect(errorOf(await next)).toMatchObject({
        kind: 'resource-limit',
        limit: 'time',
      });
      channel.dispose();
      expect(errorOf(await last).kind).toBe('cancelled');
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancels before resolving a time limit', async () => {
    vi.useFakeTimers();
    try {
      const work = deferred<TransportOutcome>();
      const fake = fakeTransport(work.promise);
      const channel = createExportChannel(fake.transport, () => ({
        id: 7,
        generation: 'doc-a',
      }));
      const pending = channel.exportNode('node-a', {
        scale: 1,
        format: 'png',
        limits: { maxMs: 5 },
      });

      await vi.advanceTimersByTimeAsync(5);

      expect(errorOf(await pending)).toMatchObject({
        kind: 'resource-limit',
        limit: 'time',
      });
      expect(fake.cancellations).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('still settles cancellation when the transport cancel call throws', async () => {
    const work = deferred<TransportOutcome>();
    const controller = new AbortController();
    const transport: ExportTransport = {
      submit: () => ({
        id: 41,
        result: work.promise,
        cancel: () => {
          throw new Error('host disappeared');
        },
      }),
      dispose() {},
    };
    const channel = createExportChannel(transport, () => ({
      id: 7,
      generation: 'doc-a',
    }));
    const pending = channel.exportNode('node-a', {
      scale: 1,
      format: 'png',
      signal: controller.signal,
    });

    controller.abort();

    expect(errorOf(await pending).kind).toBe('cancelled');
  });
});

it.each(['node', 'selection', 'region'] as const)(
  'preserves raster program omissions in a %s export',
  async (kind) => {
    const reportJson =
      '[{"code":"effect-rasterization-failed","status":"omitted","node":8}]';
    const fake = fakeTransport({ kind: 'completed', bytes: PNG, reportJson });
    const channel = createExportChannel(fake.transport, () => ({
      id: 8,
      generation: 'doc-a',
    }));
    const result =
      kind === 'node'
        ? await channel.exportNode('layer', { format: 'png', scale: 1 })
        : kind === 'selection'
          ? await channel.exportSelection(['layer'], {
              format: 'png',
              scale: 1,
            })
          : await channel.exportRegion(REGION);
    expect(result.report.outcomes).toContainEqual(
      expect.objectContaining({
        nodeId: '8',
        kind: 'omitted',
      }),
    );
  },
);
