import { describe, expect, it, vi } from 'vitest';
import { createExportChannel } from '../../../../src/render-core/readback/export/createExportChannel';
import { NativeExportTransport } from '../../../../src/render-core/readback/export/native/NativeExportTransport';
import {
  WasmExportTransport,
  type RenderCoreExportExports,
} from '../../../../src/render-core/readback/export/web/WasmExportTransport';

const REPORT_JSON = JSON.stringify([
  { code: 'backdrop-unsupported', status: 'omitted', node: 41 },
]);
const REPORT_BYTES = new TextEncoder().encode(REPORT_JSON);
const REPORT_PTR = 64;

const terminalCases = [
  [6, { kind: 'failed', detail: 'render-core PDF export failed' }],
  [
    7,
    {
      kind: 'resource-limit',
      limit: 'scene',
      detail: 'render-core PDF scene walk exceeded its export limit',
    },
  ],
  [
    8,
    {
      kind: 'failed',
      detail: 'render-core PDF export scene contains a cycle',
    },
  ],
  [
    9,
    {
      kind: 'resource-limit',
      limit: 'bytes',
      detail: 'render-core PDF export exceeded its byte budget',
    },
  ],
] as const;

function wasmTransport(status: number): WasmExportTransport {
  const heap = new Uint8Array(REPORT_PTR + REPORT_BYTES.length + 8);
  heap.set(REPORT_BYTES, REPORT_PTR);
  const mod: RenderCoreExportExports = {
    _export_node: () => 0,
    _export_region: () => 0,
    _export_step: () => 0,
    _export_status: () => 0,
    _export_cancel: () => {},
    _export_take: () => 0,
    _export_take_geometry: () => 0,
    _export_take_len: () => 0,
    _export_node_pdf: () => 0,
    _export_node_pdf_status: () => status,
    _export_node_pdf_begin: () => 0x80000000,
    _export_node_pdf_job_status: () => status,
    _export_node_pdf_take: () => 0,
    _export_node_pdf_cancel: () => {},
    _export_node_pdf_len: () => 0,
    _export_node_pdf_report: () => REPORT_PTR,
    _export_node_pdf_report_len: () => REPORT_BYTES.length,
    HEAPU8: heap,
  };
  return new WasmExportTransport(mod, {
    schedule(step) { queueMicrotask(step); },
    dispose() {},
  });
}

function nativeTransport(status: number): NativeExportTransport {
  const frame = Uint8Array.from([
    status,
    REPORT_BYTES.length,
    0,
    0,
    0,
    ...REPORT_BYTES,
  ]);
  return new NativeExportTransport({
    orderedInvoke: vi.fn().mockResolvedValue(frame),
    invoke: vi.fn(),
  });
}

async function exportPdf(transport: WasmExportTransport | NativeExportTransport) {
  const channel = createExportChannel(transport, () => ({
    id: 7,
    generation: 'doc-a',
  }));
  return await channel.exportNode('slice', {
    scale: 1,
    format: 'pdf',
    contentsOnly: false,
  });
}

describe('PDF partial report on terminal failure', () => {
  it.each(terminalCases)(
    'WASM status %i retains earlier degradations in the public ExportResult',
    async (status, expectedError) => {
      const result = await exportPdf(wasmTransport(status));

      expect(result).toEqual({
        ok: false,
        error: expectedError,
        report: {
          outcomes: [
            {
              kind: 'omitted',
              nodeId: '41',
              reason: { code: 'backdrop-unsupported' },
            },
          ],
        },
      });
    },
  );

  it.each(terminalCases)(
    'native status %i retains earlier degradations in the public ExportResult',
    async (status, expectedError) => {
      const result = await exportPdf(nativeTransport(status));

      expect(result).toEqual({
        ok: false,
        error: expectedError,
        report: {
          outcomes: [
            {
              kind: 'omitted',
              nodeId: '41',
              reason: { code: 'backdrop-unsupported' },
            },
          ],
        },
      });
    },
  );
});
