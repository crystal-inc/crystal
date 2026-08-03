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
  it('begins and awaits an addressed raster request', async () => {
    const orderedInvoke = vi.fn().mockResolvedValue(17);
    const invoke = vi.fn().mockResolvedValue({ kind: 'completed', bytes: [3, 1, 4] });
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
    expect(invoke.mock.calls.filter(([cmd]) => cmd === 'cancel_export')).toHaveLength(1);
    resolveAwait({ kind: 'cancelled' });
    await expect(ticket.result).resolves.toEqual({ kind: 'cancelled' });
  });

  it('keeps concurrent results paired with the request id returned by begin', async () => {
    const waits = new Map<number, (value: unknown) => void>();
    const orderedInvoke = vi.fn()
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

  it('keeps the direct PDF command out of the raster begin protocol', async () => {
    const orderedInvoke = vi.fn();
    const invoke = vi.fn().mockResolvedValue(Uint8Array.from([7, 8]));
    const transport = new NativeExportTransport({ orderedInvoke, invoke });

    const ticket = transport.submit({ kind: 'pdf', nodeId: 9, contentsOnly: false });

    await expect(ticket.result).resolves.toEqual({
      kind: 'completed',
      bytes: Uint8Array.from([7, 8]),
    });
    expect(invoke).toHaveBeenCalledWith('export_node_pdf', { id: 9, contentsOnly: false });
    expect(orderedInvoke).not.toHaveBeenCalled();
  });

  it('does not cancel a request after its addressed result has settled', async () => {
    const orderedInvoke = vi.fn().mockResolvedValue(29);
    const invoke = vi.fn().mockResolvedValue({ kind: 'completed', bytes: [1] });
    const transport = new NativeExportTransport({ orderedInvoke, invoke });
    const ticket = transport.submit(NODE);

    await ticket.result;
    ticket.cancel();

    expect(invoke.mock.calls.filter(([cmd]) => cmd === 'cancel_export')).toHaveLength(0);
  });
});
