import {
  createExportReportBuilder,
  exportError,
  exportOk,
  withinByteBudget,
  type ExportPlan,
  type ExportReport,
  type ExportResult,
} from '@repo/engine/export';
import type { ExportNodeIdResolver } from './types';

/** The shared report for encoded exports, which have no per-element outcomes. */
export const EMPTY_REPORT: ExportReport = createExportReportBuilder().build();

/** Map an encoded byte count that exceeds its plan to the public result. */
export function byteBudgetBlock(
  plan: ExportPlan,
  byteLength: number,
  maxBytes: number | undefined,
): ExportResult | null {
  if (!withinByteBudget(plan, byteLength)) {
    return exportError(
      {
        kind: 'resource-limit',
        limit: 'bytes',
        detail: `${byteLength} bytes exceeds maxBytes ${maxBytes}`,
      },
      EMPTY_REPORT,
    );
  }
  return null;
}

/** Map a region byte count that exceeds its plan to the public result. */
export function regionByteBudgetBlock(
  plan: ExportPlan,
  byteLength: number,
): ExportResult | null {
  if (!withinByteBudget(plan, byteLength)) {
    return exportError(
      {
        kind: 'resource-limit',
        limit: 'bytes',
        detail: 'region exceeds maxBytes',
      },
      EMPTY_REPORT,
    );
  }
  return null;
}

/** Copy a serialized export only when its pointer and length fit the wasm heap. */
export function copyWasmExportBuffer(
  mod: { readonly HEAPU8: Uint8Array },
  ptr: number,
  len: number,
): Uint8Array | null {
  if (
    !Number.isSafeInteger(ptr) ||
    !Number.isSafeInteger(len) ||
    ptr <= 0 ||
    len <= 0
  )
    return null;
  const end = ptr + len;
  if (!Number.isSafeInteger(end) || end > mod.HEAPU8.byteLength) return null;
  return mod.HEAPU8.slice(ptr, end);
}

/** Preserve the detail carried by a thrown render-core call. */
export function threwDetail(error: unknown): string {
  return `render-core export call threw: ${error instanceof Error ? error.message : String(error)}`;
}

/** What one driven wasm export job produced. */
export type ExportJobOutcome =
  | { kind: 'bytes'; bytes: Uint8Array }
  | { kind: 'cancelled' }
  | { kind: 'failed'; detail: string };

/** Lower a non-byte job outcome to the public result. */
export function jobFailure(
  outcome: Exclude<ExportJobOutcome, { kind: 'bytes' }>,
): ExportResult {
  return outcome.kind === 'cancelled'
    ? exportError({ kind: 'cancelled' }, EMPTY_REPORT)
    : exportError({ kind: 'failed', detail: outcome.detail }, EMPTY_REPORT);
}

/** Apply the page-switch guard and byte ceiling to completed node bytes. */
export function finishNodeExport(
  nodeId: string,
  id: number,
  idResolver: ExportNodeIdResolver,
  bytes: Uint8Array,
  plan: ExportPlan,
  maxBytes: number | undefined,
): ExportResult {
  if (idResolver(nodeId) !== id) {
    return exportError(
      {
        kind: 'failed',
        detail: 'interned id changed mid-export (page-switch race)',
      },
      EMPTY_REPORT,
    );
  }
  return (
    byteBudgetBlock(plan, bytes.length, maxBytes) ??
    exportOk(bytes, EMPTY_REPORT)
  );
}
