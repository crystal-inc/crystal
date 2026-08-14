import { describe, expect, it } from 'vitest';
import type { ExportRequest } from '../../../../src/render-core/readback/export/ExportTransport';
import {
  WasmExportTransport,
  type RenderCoreExportExports,
} from '../../../../src/render-core/readback/export/web/WasmExportTransport';

const PTR = 32;
const BYTES = [3, 1, 4, 1, 5];

function wasmModule() {
  const heap = new Uint8Array(128);
  heap.set(BYTES, PTR);
  const statuses = new Map<number, number>();
  const cancelled: number[] = [];
  const taken: number[] = [];
  const pdfCalls: Array<{ nodeId: number; contentsOnly: number }> = [];
  const pdfStatuses = new Map<number, number>();
  let nextId = 4;
  let nextPdfId = 0x80000000;
  let takeLen = 0;
  let pdfStatus = 3;
  let pdfLen = BYTES.length;
  const mod: RenderCoreExportExports = {
    _export_node: () => {
      const id = nextId++;
      statuses.set(id, 1);
      return id;
    },
    _export_region: () => {
      const id = nextId++;
      statuses.set(id, 1);
      return id;
    },
    _export_step: () => {
      for (const [id, status] of statuses) {
        if (status === 1 || status === 2) statuses.set(id, 3);
      }
      for (const [id, status] of pdfStatuses) {
        if (status === 1 || status === 2) pdfStatuses.set(id, pdfStatus);
      }
      return 0;
    },
    _export_status: (id) => statuses.get(id) ?? 0,
    _export_cancel: (id) => {
      cancelled.push(id);
      statuses.set(id, 5);
    },
    _export_take: (id) => {
      taken.push(id);
      const status = statuses.get(id);
      statuses.delete(id);
      takeLen = status === 3 ? BYTES.length : 0;
      return PTR;
    },
    _export_take_len: () => takeLen,
    _export_node_pdf: (nodeId, contentsOnly) => {
      pdfCalls.push({ nodeId, contentsOnly });
      return PTR;
    },
    _export_node_pdf_status: () => pdfStatus,
    _export_node_pdf_begin: (nodeId, contentsOnly) => {
      pdfCalls.push({ nodeId, contentsOnly });
      const id = nextPdfId++;
      pdfStatuses.set(id, 1);
      return id | 0;
    },
    _export_node_pdf_job_status: (id) => pdfStatuses.get(id >>> 0) ?? 0,
    _export_node_pdf_take: (id) => {
      pdfStatuses.delete(id >>> 0);
      return PTR;
    },
    _export_node_pdf_cancel: (id) => {
      pdfStatuses.delete(id >>> 0);
    },
    _export_node_pdf_len: () => pdfLen,
    _export_node_pdf_report: () => 0,
    _export_node_pdf_report_len: () => 0,
    HEAPU8: heap,
  };
  return {
    mod,
    statuses,
    cancelled,
    taken,
    pdfCalls,
    setPdfStatus(status: number) {
      pdfStatus = status;
      pdfLen = status === 3 ? BYTES.length : 0;
    },
  };
}

const NODE: ExportRequest = {
  kind: 'node',
  nodeId: 8,
  scale: 2,
  format: 0,
  quality: 90,
  contentsOnly: true,
};

describe('WasmExportTransport', () => {
  function manualScheduler() {
    let pending: (() => void) | null = null;
    return {
      scheduler: {
        schedule(step: () => void) {
          pending ??= step;
        },
        dispose() {
          pending = null;
        },
      },
      run() {
        const step = pending;
        pending = null;
        step?.();
      },
    };
  }

  it('drives and takes each completed request by its returned id', async () => {
    const host = wasmModule();
    const scheduled: (() => void)[] = [];
    const transport = new WasmExportTransport(host.mod, {
      schedule: (step) => scheduled.push(step),
      dispose() {},
    });

    const first = transport.submit(NODE);
    const second = transport.submit(NODE);
    scheduled.shift()?.();

    expect(await first.result).toEqual({ kind: 'completed', bytes: Uint8Array.from(BYTES) });
    expect(await second.result).toEqual({ kind: 'completed', bytes: Uint8Array.from(BYTES) });
    expect(host.taken).toEqual([first.id, second.id]);
  });

  it('cancels the addressed request idempotently', async () => {
    const host = wasmModule();
    const transport = new WasmExportTransport(host.mod, { schedule() {}, dispose() {} });
    const ticket = transport.submit(NODE);

    ticket.cancel();
    ticket.cancel();

    expect(await ticket.result).toEqual({ kind: 'cancelled' });
    expect(host.cancelled).toEqual([ticket.id]);
  });

  it('drives a PDF through the shared scheduler before taking its addressed result', async () => {
    const host = wasmModule();
    const manual = manualScheduler();
    const transport = new WasmExportTransport(host.mod, manual.scheduler);

    const ticket = transport.submit({
      kind: 'pdf',
      nodeId: 8,
      contentsOnly: false,
    });

    // The degradation report rides with the bytes it describes — read in the
    // same call, because the buffer is overwritten by the next export.
    let settled = false;
    void ticket.result.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    manual.run();
    expect(await ticket.result).toEqual({
      kind: 'completed',
      bytes: Uint8Array.from(BYTES),
      reportJson: '',
    });
    expect(ticket.id).toBe(0x80000000);
    expect(host.pdfCalls).toEqual([{ nodeId: 8, contentsOnly: 0 }]);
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
  ])('preserves queued PDF terminal status %i', async (status, expected) => {
    const host = wasmModule();
    host.setPdfStatus(status);
    const manual = manualScheduler();
    const transport = new WasmExportTransport(host.mod, manual.scheduler);

    const ticket = transport.submit({
      kind: 'pdf',
      nodeId: 8,
      contentsOnly: true,
    });

    manual.run();
    await expect(ticket.result).resolves.toEqual(expected);
  });

  it.each([
    [4, { kind: 'rejected' }],
    [5, { kind: 'cancelled' }],
    [6, { kind: 'failed', detail: 'render-core export failed' }],
    [7, {
      kind: 'resource-limit',
      limit: 'scene',
      detail: 'render-core scene walk exceeded its export limit',
    }],
    [8, { kind: 'failed', detail: 'render-core export scene contains a cycle' }],
    [9, {
      kind: 'resource-limit',
      limit: 'bytes',
      detail: 'render-core raster export exceeded its byte budget',
    }],
  ])('maps terminal status %i before taking bytes', async (status, expected) => {
    const host = wasmModule();
    const manual = manualScheduler();
    const transport = new WasmExportTransport(host.mod, manual.scheduler);
    const ticket = transport.submit(NODE);

    host.statuses.set(ticket.id, status);
    manual.run();

    expect(await ticket.result).toEqual(expected);
    expect(host.taken).toEqual([ticket.id]);
  });

  it('reports unknown ids as failed rather than accepting another request', async () => {
    const host = wasmModule();
    const manual = manualScheduler();
    const transport = new WasmExportTransport(host.mod, manual.scheduler);
    const ticket = transport.submit(NODE);

    host.statuses.delete(ticket.id);
    manual.run();

    expect(await ticket.result).toMatchObject({ kind: 'failed' });
  });

  it.each(['step', 'status', 'take'] as const)(
    'reclaims accepted work before settling a throwing wasm %s call',
    async (failure) => {
      const host = wasmModule();
      const manual = manualScheduler();
      const transport = new WasmExportTransport(host.mod, manual.scheduler);
      const ticket = transport.submit(NODE);

      if (failure === 'step') {
        host.mod._export_step = () => {
          throw new Error('step unavailable');
        };
      } else if (failure === 'status') {
        host.mod._export_status = () => {
          throw new Error('status unavailable');
        };
      } else {
        host.statuses.set(ticket.id, 3);
        const take = host.mod._export_take;
        let first = true;
        host.mod._export_take = (id) => {
          if (first) {
            first = false;
            throw new Error('take unavailable');
          }
          return take(id);
        };
      }

      manual.run();
      const outcome = await ticket.result;

      expect(outcome).toMatchObject({ kind: 'failed' });
      expect(host.cancelled).toEqual([ticket.id]);
      expect(host.taken).toEqual([ticket.id]);
    },
  );
});
