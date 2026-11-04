import { describe, expect, it, vi } from 'vitest';
import type { ExportRequest } from '../../../../src/render-core/readback/export/ExportTransport';
import { NativeExportTransport } from '../../../../src/render-core/readback/export/native/NativeExportTransport';

const NODE: ExportRequest = {
  kind: 'node',
  nodeId: 8,
  scale: 2,
  format: 0,
  quality: 90,
  contentsOnly: true,
};

describe('NativeExportTransport', () => {
  it('begins an ordered selection job and returns its union geometry', async () => {
    const orderedInvoke = vi.fn().mockResolvedValue(17);
    const invoke = vi.fn().mockResolvedValue({ kind: 'completed', bytes: [3, 1, 4], geometry: [-1, 3, 21, 10] });
    const transport = new NativeExportTransport({ orderedInvoke, invoke });
    const ticket = transport.submit({ kind: 'selection', nodeIds: [11, 7], scale: 1.25, format: 0, quality: 90, contentsOnly: false });
    expect(await ticket.result).toEqual({ kind: 'completed', bytes: Uint8Array.from([3, 1, 4]), geometry: { deviceLeft: -1, deviceTop: 3, deviceWidth: 21, deviceHeight: 10 } });
    expect(orderedInvoke).toHaveBeenCalledWith('begin_export_selection', { nodeIds: [11, 7], scale: 1.25, format: 0, quality: 90, contentsOnly: false });
    expect(invoke).toHaveBeenCalledWith('await_export', { id: 17 });
  });

  it('begins and awaits an addressed raster request', async () => {
    const orderedInvoke = vi.fn().mockResolvedValue(17);
    const invoke = vi
      .fn()
      .mockResolvedValue({ kind: 'completed', bytes: [3, 1, 4] });
    const transport = new NativeExportTransport({ orderedInvoke, invoke });

    const ticket = transport.submit(NODE);

    await expect(ticket.result).resolves.toEqual({
      kind: 'completed',
      bytes: Uint8Array.from([3, 1, 4]),
    });
    expect(orderedInvoke).toHaveBeenCalledWith('begin_export_node', {
      id: 8,
      scale: 2,
      format: 0,
      quality: 90,
      contentsOnly: true,
    });
    expect(invoke).toHaveBeenCalledWith('await_export', { id: 17 });
  });

  it.each([
    [
      {
        kind: 'resourceLimit',
        limit: 'scene',
        detail: 'render-core scene walk exceeded its export limit',
      },
      {
        kind: 'resource-limit',
        limit: 'scene',
        detail: 'render-core scene walk exceeded its export limit',
      },
    ],
    [
      {
        kind: 'resourceLimit',
        limit: 'bytes',
        detail: 'render-core raster export exceeded its byte budget',
      },
      {
        kind: 'resource-limit',
        limit: 'bytes',
        detail: 'render-core raster export exceeded its byte budget',
      },
    ],
    [
      {
        kind: 'sceneCycle',
        detail: 'render-core export scene contains a cycle',
      },
      {
        kind: 'failed',
        detail: 'render-core export scene contains a cycle',
      },
    ],
  ])('preserves native terminal scene outcome %o', async (remote, expected) => {
    const transport = new NativeExportTransport({
      orderedInvoke: vi.fn().mockResolvedValue(17),
      invoke: vi.fn().mockResolvedValue(remote),
    });

    await expect(transport.submit(NODE).result).resolves.toEqual(expected);
  });

  it('cancels the remote request once even while its await is outstanding', async () => {
    let resolveAwait!: (value: unknown) => void;
    const orderedInvoke = vi.fn().mockResolvedValue(23);
    const invoke = vi.fn((cmd: string) => {
      if (cmd === 'await_export') {
        return new Promise((resolve) => {
          resolveAwait = resolve;
        });
      }
      return Promise.resolve(true);
    });
    const transport = new NativeExportTransport({ orderedInvoke, invoke });
    const ticket = transport.submit(NODE);
    await Promise.resolve();
    await Promise.resolve();

    ticket.cancel();
    ticket.cancel();

    expect(invoke).toHaveBeenCalledWith('cancel_export', { id: 23 });
    expect(
      invoke.mock.calls.filter(([cmd]) => cmd === 'cancel_export'),
    ).toHaveLength(1);
    resolveAwait({ kind: 'cancelled' });
    await expect(ticket.result).resolves.toEqual({ kind: 'cancelled' });
  });

  it('keeps concurrent results paired with the request id returned by begin', async () => {
    const waits = new Map<number, (value: unknown) => void>();
    const orderedInvoke = vi
      .fn()
      .mockResolvedValueOnce(31)
      .mockResolvedValueOnce(32);
    const invoke = vi.fn((cmd: string, args?: unknown) => {
      if (cmd !== 'await_export') return Promise.resolve(true);
      const id = (args as { id: number }).id;
      return new Promise((resolve) => waits.set(id, resolve));
    });
    const transport = new NativeExportTransport({ orderedInvoke, invoke });

    const first = transport.submit(NODE);
    const second = transport.submit(NODE);
    await Promise.resolve();
    await Promise.resolve();
    waits.get(32)?.({ kind: 'completed', bytes: [2] });
    waits.get(31)?.({ kind: 'completed', bytes: [1] });

    await expect(first.result).resolves.toEqual({
      kind: 'completed',
      bytes: Uint8Array.from([1]),
    });
    await expect(second.result).resolves.toEqual({
      kind: 'completed',
      bytes: Uint8Array.from([2]),
    });
  });

  it('dispatches direct PDF through the ordered mutation lane, unframing the report', async () => {
    // The native host frames `[status u8][report_len u32 LE][report][pdf]`, so
    // the report reaches the caller with the export it describes rather than
    // needing a second round trip that could only describe a different one.
    const report = new TextEncoder().encode('[]');
    const framed = Uint8Array.from([3, report.length, 0, 0, 0, ...report, 7, 8]);
    const orderedInvoke = vi.fn().mockResolvedValue(framed);
    const invoke = vi.fn();
    const transport = new NativeExportTransport({ orderedInvoke, invoke });

    const ticket = transport.submit({
      kind: 'pdf',
      nodeId: 9,
      contentsOnly: false,
    });

    await expect(ticket.result).resolves.toEqual({
      kind: 'completed',
      bytes: Uint8Array.from([7, 8]),
      reportJson: '[]',
    });
    expect(orderedInvoke).toHaveBeenCalledWith('export_node_pdf', {
      id: 9,
      contentsOnly: false,
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each([
    [
      7,
      {
        kind: 'resource-limit',
        limit: 'scene',
        detail: 'render-core PDF scene walk exceeded its export limit',
        reportJson: '',
      },
    ],
    [
      8,
      {
        kind: 'failed',
        detail: 'render-core PDF export scene contains a cycle',
        reportJson: '',
      },
    ],
    [
      9,
      {
        kind: 'resource-limit',
        limit: 'bytes',
        detail: 'render-core PDF export exceeded its byte budget',
        reportJson: '',
      },
    ],
    [
      6,
      {
        kind: 'failed',
        detail: 'render-core PDF export failed',
        reportJson: '',
      },
    ],
  ])(
    'preserves native synchronous PDF terminal status %i',
    async (status, expected) => {
      const transport = new NativeExportTransport({
        orderedInvoke: vi
          .fn()
          .mockResolvedValue(Uint8Array.from([status, 0, 0, 0, 0])),
        invoke: vi.fn(),
      });

      const ticket = transport.submit({
        kind: 'pdf',
        nodeId: 9,
        contentsOnly: false,
      });

      await expect(ticket.result).resolves.toEqual(expected);
    },
  );

  it('reports host death once when direct PDF dispatch reaches a dead host', async () => {
    const orderedInvoke = vi.fn().mockRejectedValue(new Error('host dead'));
    const onHostDead = vi.fn();
    const transport = new NativeExportTransport({
      orderedInvoke,
      invoke: vi.fn(),
      onHostDead,
    });

    const ticket = transport.submit({
      kind: 'pdf',
      nodeId: 9,
      contentsOnly: false,
    });

    await expect(ticket.result).resolves.toEqual({
      kind: 'failed',
      detail: 'native host rejected the PDF export: host dead',
    });
    expect(onHostDead).toHaveBeenCalledOnce();
  });

  it('does not cancel a request after its addressed result has settled', async () => {
    const orderedInvoke = vi.fn().mockResolvedValue(29);
    const invoke = vi.fn().mockResolvedValue({ kind: 'completed', bytes: [1] });
    const transport = new NativeExportTransport({ orderedInvoke, invoke });
    const ticket = transport.submit(NODE);

    await ticket.result;
    ticket.cancel();

    expect(
      invoke.mock.calls.filter(([cmd]) => cmd === 'cancel_export'),
    ).toHaveLength(0);
  });

  it('reclaims accepted work before settling an await failure and reports host death once', async () => {
    let rejectAwait!: (error: Error) => void;
    const awaited = new Promise<never>((_resolve, reject) => {
      rejectAwait = reject;
    });
    let finishCleanup!: () => void;
    const cleanup = new Promise<void>((resolve) => {
      finishCleanup = resolve;
    });
    const settled = vi.fn();
    const onHostDead = vi.fn();
    const orderedInvoke = vi.fn().mockResolvedValue(37);
    const invoke = vi.fn((command: string) => {
      if (command === 'await_export') return awaited;
      if (command === 'cancel_export') return cleanup;
      return Promise.resolve(undefined);
    });
    const transport = new NativeExportTransport({
      orderedInvoke,
      invoke,
      onHostDead,
    });

    const ticket = transport.submit(NODE);
    void ticket.result.then(settled);
    await Promise.resolve();
    await Promise.resolve();
    ticket.cancel();
    rejectAwait(new Error('host dead'));
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(
      invoke.mock.calls.filter(([cmd]) => cmd === 'cancel_export'),
    ).toEqual([['cancel_export', { id: 37 }]]);
    expect(settled).not.toHaveBeenCalled();
    expect(onHostDead).toHaveBeenCalledTimes(1);

    finishCleanup();
    await expect(ticket.result).resolves.toEqual({
      kind: 'failed',
      detail: 'native host rejected the export: host dead',
    });
    expect(
      invoke.mock.calls.filter(([cmd]) => cmd === 'cancel_export'),
    ).toHaveLength(1);
    expect(onHostDead).toHaveBeenCalledTimes(1);
  });
});


it('preserves final signed device framing from the same native completed outcome', async () => {
  const transport = new NativeExportTransport({
    orderedInvoke: vi.fn().mockResolvedValue(17),
    invoke: vi.fn().mockResolvedValue({ kind: 'completed', bytes: [3, 1, 4], geometry: [-7, -9, 23, 11] }),
  });
  await expect(transport.submit(NODE).result).resolves.toEqual({
    kind: 'completed', bytes: Uint8Array.from([3, 1, 4]),
    geometry: { deviceLeft: -7, deviceTop: -9, deviceWidth: 23, deviceHeight: 11 },
  });
});


it.each([{ geometry: [0, 0, 0, 1] }, { geometry: [0, 0, 1, -1] }, { geometry: [0.5, 0, 1, 1] }, { geometry: [2147483648, 0, 1, 1] }])(
  'rejects invalid native final geometry $geometry', async ({ geometry }) => {
    const transport = new NativeExportTransport({
      orderedInvoke: vi.fn().mockResolvedValue(17),
      invoke: vi.fn().mockResolvedValue({ kind: 'completed', bytes: [3, 1, 4], geometry }),
    });
    await expect(transport.submit(NODE).result).resolves.toMatchObject({ kind: 'failed', detail: expect.stringContaining('Invalid raster export geometry') });
  },
);
