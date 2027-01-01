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
    _export_take_geometry: () => 0,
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

  it('copies ordered unsigned selection ids into temporary WASM memory and frees it after admission', async () => {
    const host = wasmModule();
    const manual = manualScheduler();
    const allocations: number[] = [];
    const frees: number[] = [];
    const calls: number[][] = [];
    let ids: number[] = [];
    host.mod._malloc = (length) => {
      allocations.push(length);
      return 80;
    };
    host.mod._free = (ptr) => {
      frees.push(ptr);
    };
    host.mod._export_selection = (ptr, length, ...options) => {
      const view = new DataView(host.mod.HEAPU8.buffer, ptr, length * 4);
      ids = Array.from({ length }, (_, index) =>
        view.getUint32(index * 4, true),
      );
      calls.push([ptr, length, ...options]);
      return host.mod._export_node(0, 1, 0, 90, 1, 0);
    };
    const transport = new WasmExportTransport(host.mod, manual.scheduler);
    const ticket = transport.submit({
      kind: 'selection',
      nodeIds: [0xfffffffe, 7],
      scale: 1.25,
      format: 1,
      quality: 82,
      contentsOnly: false,
    });
    expect(ids).toEqual([0xfffffffe, 7]);
    expect(calls).toEqual([[80, 2, 1.25, 1, 82, 0, 0]]);
    expect(allocations).toEqual([8]);
    expect(frees).toEqual([80]);
    manual.run();
    expect(await ticket.result).toMatchObject({
      kind: 'completed',
      bytes: Uint8Array.from(BYTES),
    });
  });

  it('rejects unavailable selection exports and frees temporary memory when submission throws', () => {
    const host = wasmModule();
    const transport = new WasmExportTransport(host.mod, {
      schedule() {},
      dispose() {},
    });
    const selection: ExportRequest = {
      kind: 'selection',
      nodeIds: [7],
      scale: 1,
      format: 0,
      quality: 90,
      contentsOnly: true,
    };
    expect(() => transport.submit(selection)).toThrow(
      'selection export is unavailable',
    );
    const frees: number[] = [];
    host.mod._malloc = () => 80;
    host.mod._free = (ptr) => {
      frees.push(ptr);
    };
    host.mod._export_selection = () => {
      throw new Error('host unavailable');
    };
    expect(() => transport.submit(selection)).toThrow('host unavailable');
    expect(frees).toEqual([80]);
  });

  it('exports at a time through _export_node_at and keeps _export_node for plain requests', () => {
    const host = wasmModule();
    const timed: number[][] = [];
    const plain: number[][] = [];
    const base = host.mod._export_node;
    host.mod._export_node = (...args) => {
      plain.push(args);
      return base(...args);
    };
    host.mod._export_node_at = (...args) => {
      timed.push(args);
      return base(args[0], args[1], args[2], args[3], args[4], args[5]);
    };
    const transport = new WasmExportTransport(host.mod, {
      schedule() {},
      dispose() {},
    });

    transport.submit(NODE);
    expect(plain).toEqual([[8, 2, 0, 90, 1, 0]]);
    expect(timed).toEqual([]);

    transport.submit({ ...NODE, timeS: 1.5 });
    transport.submit({ ...NODE, format: 2 });
    expect(timed).toEqual([
      [8, 2, 0, 90, 1, 0, 1.5],
      [8, 2, 2, 90, 1, 0, 0],
    ]);
    expect(plain).toHaveLength(1);
  });

  it('fails explicitly, not by crashing, when an older module lacks _export_node_at', () => {
    const host = wasmModule();
    const transport = new WasmExportTransport(host.mod, {
      schedule() {},
      dispose() {},
    });
    expect(() => transport.submit({ ...NODE, timeS: 1 })).toThrow(
      'timed export is unavailable',
    );
    expect(() => transport.submit({ ...NODE, format: 2 })).toThrow(
      'timed export is unavailable',
    );
    expect(() => transport.submit(NODE)).not.toThrow();
  });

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

    expect(await first.result).toEqual({
      kind: 'completed',
      bytes: Uint8Array.from(BYTES),
    });
    expect(await second.result).toEqual({
      kind: 'completed',
      bytes: Uint8Array.from(BYTES),
    });
    expect(host.taken).toEqual([first.id, second.id]);
  });

  it('cancels the addressed request idempotently', async () => {
    const host = wasmModule();
    const transport = new WasmExportTransport(host.mod, {
      schedule() {},
      dispose() {},
    });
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

    // The degradation report rides with the bytes it describes: read in the
    // same call, because the buffer is overwritten by the next export.
    let settled = false;
    void ticket.result.then(() => {
      settled = true;
    });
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

  it('keeps queued PDF terminal statuses separate across jobs', async () => {
    const cases = [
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
    ] as const;
    const host = wasmModule();
    const manual = manualScheduler();
    const transport = new WasmExportTransport(host.mod, manual.scheduler);

    try {
      let id = 0x80000000;
      for (const [status, expected] of cases) {
        host.setPdfStatus(status);
        const ticket = transport.submit({
          kind: 'pdf',
          nodeId: 8,
          contentsOnly: true,
        });
        expect(ticket.id).toBe(id++);
        manual.run();
        expect(await ticket.result, `PDF status ${status}`).toEqual(expected);
      }
      expect(host.pdfCalls).toEqual([
        { nodeId: 8, contentsOnly: 1 },
        { nodeId: 8, contentsOnly: 1 },
        { nodeId: 8, contentsOnly: 1 },
      ]);
    } finally {
      transport.dispose();
    }
  });

  it('maps every raster terminal status and reclaims each addressed job', async () => {
    const cases = [
      [4, { kind: 'rejected' }],
      [5, { kind: 'cancelled' }],
      [6, { kind: 'failed', detail: 'render-core export failed' }],
      [
        7,
        {
          kind: 'resource-limit',
          limit: 'scene',
          detail: 'render-core scene walk exceeded its export limit',
        },
      ],
      [
        8,
        { kind: 'failed', detail: 'render-core export scene contains a cycle' },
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
    ] as const;
    const host = wasmModule();
    const manual = manualScheduler();
    const transport = new WasmExportTransport(host.mod, manual.scheduler);

    try {
      let id = 4;
      for (const [status, expected] of cases) {
        const ticket = transport.submit(NODE);
        expect(ticket.id).toBe(id++);
        host.statuses.set(ticket.id, status);
        const previousTakes = [...host.taken];
        manual.run();
        expect(await ticket.result, `raster status ${status}`).toEqual(
          expected,
        );
        expect(host.taken).toEqual([...previousTakes, ticket.id]);
        expect(host.statuses.has(ticket.id)).toBe(false);
      }
    } finally {
      transport.dispose();
    }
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
  it('takes signed final geometry from the same addressed WASM artifact as the bytes', async () => {
    const host = wasmModule();
    const geometryPointer = 80;
    const view = new DataView(host.mod.HEAPU8.buffer);
    [-7, -9, 23, 11].forEach((value, index) =>
      view.setInt32(geometryPointer + index * 4, value, true),
    );
    host.mod._export_take_geometry = () => geometryPointer;
    const manual = manualScheduler();
    const transport = new WasmExportTransport(host.mod, manual.scheduler);
    const ticket = transport.submit(NODE);
    manual.run();
    expect(await ticket.result).toEqual({
      kind: 'completed',
      bytes: Uint8Array.from(BYTES),
      geometry: {
        deviceLeft: -7,
        deviceTop: -9,
        deviceWidth: 23,
        deviceHeight: 11,
      },
    });
    transport.dispose();
  });
});

it('keeps omitted program effects beside the addressed raster bytes', async () => {
  const host = wasmModule();
  const reportJson =
    '[{"code":"effect-rasterization-failed","status":"omitted","node":8}]';
  const report = new TextEncoder().encode(reportJson);
  const heap = new Uint8Array(256);
  heap.set(BYTES, PTR);
  heap.set(report, 128);
  host.mod.HEAPU8 = heap;
  host.mod._export_node_pdf_report = () => 128;
  host.mod._export_node_pdf_report_len = () => report.length;
  const transport = new WasmExportTransport(host.mod, {
    schedule(step) {
      queueMicrotask(step);
    },
    dispose() {},
  });
  expect(await transport.submit(NODE).result).toMatchObject({
    kind: 'completed',
    bytes: Uint8Array.from(BYTES),
    reportJson,
  });
  host.mod._export_node_pdf_report_len = () => 0;
  expect(await transport.submit(NODE).result).not.toHaveProperty('reportJson');
  transport.dispose();
});
