import { describe, expect, it, vi } from 'vitest';
import { fc, it as propertyIt } from '@fast-check/vitest';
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

function rasterReply(bytes: number[], geometry?: number[]): Uint8Array {
  const frame = new Uint8Array(3 + (geometry ? 16 : 0) + bytes.length);
  frame.set([1, 3, geometry ? 1 : 0]);
  if (geometry)
    geometry.forEach((value, index) =>
      new DataView(frame.buffer).setInt32(3 + index * 4, value, true),
    );
  frame.set(bytes, geometry ? 19 : 3);
  return frame;
}

propertyIt.prop([
  fc.uint8Array({ minLength: 1, maxLength: 4096 }),
  fc.tuple(
    fc.integer({ min: -2147483648, max: 2147483647 }),
    fc.integer({ min: -2147483648, max: 2147483647 }),
    fc.integer({ min: 1, max: 2147483647 }),
    fc.integer({ min: 1, max: 2147483647 }),
  ),
  fc.integer({ min: 0, max: 16 }),
])(
  'preserves arbitrary image bytes and signed geometry from a bounded binary view',
  async (bytes, geometry, offset) => {
    const frame = rasterReply([...bytes], geometry);
    const padded = new Uint8Array(offset + frame.length + 7);
    padded.set(frame, offset);
    const transport = new NativeExportTransport({
      orderedInvoke: vi.fn().mockResolvedValue(17),
      invoke: vi
        .fn()
        .mockResolvedValue(new DataView(padded.buffer, offset, frame.length)),
    });
    expect(await transport.submit(NODE).result).toEqual({
      kind: 'completed',
      bytes,
      geometry: {
        deviceLeft: geometry[0],
        deviceTop: geometry[1],
        deviceWidth: geometry[2],
        deviceHeight: geometry[3],
      },
    });
  },
);

it('pairs plain and timed requests with owned bytes and signed device geometry', async () => {
  const plainFrame = Uint8Array.of(1, 3, 0, 3, 1, 4);
  const orderedInvoke = vi
    .fn()
    .mockResolvedValueOnce(17)
    .mockResolvedValueOnce(18)
    .mockResolvedValueOnce(19);
  const invoke = vi
    .fn()
    .mockResolvedValueOnce(plainFrame.buffer)
    .mockResolvedValueOnce(rasterReply([1, 2, 3, 255]))
    .mockResolvedValueOnce(rasterReply([3, 1, 4], [-7, -9, 23, 11]));
  const transport = new NativeExportTransport({ orderedInvoke, invoke });

  const outcome = await transport.submit(NODE).result;
  expect(outcome).toEqual({ kind: 'completed', bytes: Uint8Array.of(3, 1, 4) });
  plainFrame.fill(0);
  expect(outcome).toEqual({ kind: 'completed', bytes: Uint8Array.of(3, 1, 4) });
  expect(orderedInvoke).toHaveBeenNthCalledWith(1, 'begin_export_node', {
    id: 8,
    scale: 2,
    format: 0,
    quality: 90,
    contentsOnly: true,
  });
  expect(orderedInvoke.mock.calls[0]?.[1]).not.toHaveProperty('timeS');
  expect(invoke).toHaveBeenNthCalledWith(1, 'await_export', { id: 17 });

  await expect(
    transport.submit({ ...NODE, format: 2, timeS: 0.5 }).result,
  ).resolves.toEqual({
    kind: 'completed',
    bytes: Uint8Array.of(1, 2, 3, 255),
  });
  expect(orderedInvoke).toHaveBeenNthCalledWith(2, 'begin_export_node', {
    id: 8,
    scale: 2,
    format: 2,
    quality: 90,
    contentsOnly: true,
    timeS: 0.5,
  });
  expect(invoke).toHaveBeenNthCalledWith(2, 'await_export', { id: 18 });

  await expect(transport.submit(NODE).result).resolves.toEqual({
    kind: 'completed',
    bytes: Uint8Array.of(3, 1, 4),
    geometry: {
      deviceLeft: -7,
      deviceTop: -9,
      deviceWidth: 23,
      deviceHeight: 11,
    },
  });
  expect(orderedInvoke).toHaveBeenNthCalledWith(3, 'begin_export_node', {
    id: 8,
    scale: 2,
    format: 0,
    quality: 90,
    contentsOnly: true,
  });
  expect(orderedInvoke.mock.calls[2]?.[1]).not.toHaveProperty('timeS');
  expect(invoke).toHaveBeenNthCalledWith(3, 'await_export', { id: 19 });
  expect(orderedInvoke).toHaveBeenCalledTimes(3);
  expect(invoke).toHaveBeenCalledTimes(3);
});

it('rejects malformed or nonterminal frames without poisoning later addressed raster jobs', async () => {
  const malformedFrames = [
    [],
    [1],
    [1, 3],
    [2, 3, 0, 7],
    [1, 3, 2, 7],
    [1, 0, 0],
    [1, 1, 0],
    [1, 2, 0],
    [1, 3, 0],
    [1, 3, 1, 7],
    [1, 5, 0, 7],
    [1, 5, 1],
  ];
  const terminalStatuses = [
    [4, { kind: 'rejected' }],
    [5, { kind: 'cancelled' }],
    [6, { kind: 'failed' }],
  ] as const;
  const orderedInvoke = vi.fn();
  const invoke = vi.fn();
  const transport = new NativeExportTransport({ orderedInvoke, invoke });
  let remoteId = 16;
  const submitFrame = async (frame: Uint8Array | ArrayBuffer) => {
    remoteId++;
    orderedInvoke.mockResolvedValueOnce(remoteId);
    invoke.mockResolvedValueOnce(frame);
    const result = await transport.submit(NODE).result;
    expect(invoke).toHaveBeenLastCalledWith('await_export', { id: remoteId });
    return result;
  };

  for (const frame of malformedFrames) {
    expect(
      await submitFrame(Uint8Array.from(frame)),
      JSON.stringify(frame),
    ).toMatchObject({
      kind: 'failed',
    });
  }
  for (const [status, expected] of terminalStatuses) {
    expect(
      await submitFrame(Uint8Array.of(1, status, 0).buffer),
      String(status),
    ).toMatchObject(expected);
  }

  expect(await submitFrame(rasterReply([3, 1, 4]))).toEqual({
    kind: 'completed',
    bytes: Uint8Array.of(3, 1, 4),
  });
  expect(orderedInvoke).toHaveBeenCalledTimes(16);
  expect(invoke).toHaveBeenCalledTimes(16);
  transport.dispose();
});

describe('NativeExportTransport', () => {
  it('begins an ordered selection job and returns its union geometry', async () => {
    const orderedInvoke = vi.fn().mockResolvedValue(17);
    const invoke = vi
      .fn()
      .mockResolvedValue(rasterReply([3, 1, 4], [-1, 3, 21, 10]));
    const transport = new NativeExportTransport({ orderedInvoke, invoke });
    const ticket = transport.submit({
      kind: 'selection',
      nodeIds: [11, 7],
      scale: 1.25,
      format: 0,
      quality: 90,
      contentsOnly: false,
    });
    expect(await ticket.result).toEqual({
      kind: 'completed',
      bytes: Uint8Array.from([3, 1, 4]),
      geometry: {
        deviceLeft: -1,
        deviceTop: 3,
        deviceWidth: 21,
        deviceHeight: 10,
      },
    });
    expect(orderedInvoke).toHaveBeenCalledWith('begin_export_selection', {
      nodeIds: [11, 7],
      scale: 1.25,
      format: 0,
      quality: 90,
      contentsOnly: false,
    });
    expect(invoke).toHaveBeenCalledWith('await_export', { id: 17 });
  });

  it('preserves independent scene, byte-budget and cycle outcomes on one raster transport', async () => {
    const cases = [
      [
        7,
        {
          kind: 'resource-limit',
          limit: 'scene',
          detail: 'render-core scene walk exceeded its export limit',
        },
      ],
      [
        9,
        {
          kind: 'resource-limit',
          limit: 'bytes',
          detail: 'render-core raster export exceeded its byte budget',
        },
      ],
      [
        10,
        {
          kind: 'resource-limit',
          limit: 'bytes',
          fileBytes: true,
          detail: 'render-core raster export exceeded its byte budget',
        },
      ],
      [
        8,
        {
          kind: 'failed',
          detail: 'render-core export scene contains a cycle',
        },
      ],
    ] as const;
    const orderedInvoke = vi
      .fn()
      .mockResolvedValueOnce(17)
      .mockResolvedValueOnce(18)
      .mockResolvedValueOnce(19)
      .mockResolvedValueOnce(20);
    const invoke = vi.fn();
    const transport = new NativeExportTransport({ orderedInvoke, invoke });

    for (const [index, [status, expected]] of cases.entries()) {
      invoke.mockResolvedValueOnce(Uint8Array.of(1, status, 0));
      expect(await transport.submit(NODE).result, String(status)).toEqual(
        expected,
      );
      expect(invoke).toHaveBeenNthCalledWith(index + 1, 'await_export', {
        id: index + 17,
      });
    }
    expect(invoke).toHaveBeenCalledTimes(cases.length);
    transport.dispose();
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
    resolveAwait(Uint8Array.of(1, 5, 0));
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
    waits.get(32)?.(rasterReply([2]));
    waits.get(31)?.(rasterReply([1]));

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
    const framed = Uint8Array.from([
      3,
      report.length,
      0,
      0,
      0,
      ...report,
      7,
      8,
    ]);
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
    const invoke = vi.fn().mockResolvedValue(rasterReply([1]));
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

it.each([
  { geometry: [0, 0, 0, 1] },
  { geometry: [0, 0, 1, -1] },
  { geometry: [0, 0, -1, 1] },
  { geometry: [0, 0, 1, 0] },
])('rejects invalid native final geometry $geometry', async ({ geometry }) => {
  const transport = new NativeExportTransport({
    orderedInvoke: vi.fn().mockResolvedValue(17),
    invoke: vi.fn().mockResolvedValue(rasterReply([3, 1, 4], geometry)),
  });
  await expect(transport.submit(NODE).result).resolves.toMatchObject({
    kind: 'failed',
    detail: expect.stringContaining('Invalid raster export geometry'),
  });
});

it('decodes a V2 omitted-effects report without changing the raster payload', async () => {
  const reportJson =
    '[{"code":"effect-rasterization-failed","status":"omitted","node":8}]';
  const report = new TextEncoder().encode(reportJson);
  const frame = new Uint8Array(7 + report.length + 3);
  frame.set([2, 3, 0]);
  new DataView(frame.buffer).setUint32(3, report.length, true);
  frame.set(report, 7);
  frame.set([3, 1, 4], 7 + report.length);
  const transport = new NativeExportTransport({
    orderedInvoke: vi.fn().mockResolvedValue(17),
    invoke: vi.fn().mockResolvedValue(frame),
  });
  expect(await transport.submit(NODE).result).toEqual({
    kind: 'completed',
    bytes: Uint8Array.of(3, 1, 4),
    reportJson,
  });
});
