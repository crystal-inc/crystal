import {
  createExportReportBuilder,
  exportError,
  exportOk,
  withinByteBudget,
  type ExportPlan,
  type ExportReport,
  type ExportResult,
} from '@repo/engine/export';
import type { ExportNodeIdResolver, ResolvedExportNode } from './types';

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
/** Apply the page-switch guard and byte ceiling to completed node bytes. */
export function finishNodeExport(
  nodeId: string,
  source: ResolvedExportNode,
  idResolver: ExportNodeIdResolver,
  bytes: Uint8Array,
  plan: ExportPlan,
  maxBytes: number | undefined,
  /** What the conversion cost, as the renderer recorded it. */
  report: ExportReport,
): ExportResult {
  const current = idResolver(nodeId);
  if (
    current?.id !== source.id ||
    !Object.is(current.generation, source.generation)
  ) {
    return exportError(
      {
        kind: 'failed',
        detail: 'interned id changed mid-export (page-switch race)',
      },
      EMPTY_REPORT,
    );
  }
  return (
    byteBudgetBlock(plan, bytes.length, maxBytes) ?? exportOk(bytes, report)
  );
}

/**
 * The report render-core gave, with each outcome naming the scene node its wire id
 * stands for in `source`'s generation. An id the generation no longer knows keeps
 * its wire number, which names no node.
 */
export function attributeReport(
  report: ExportReport,
  source: ResolvedExportNode,
): ExportReport {
  if (!source.nodeIdsOf || report.outcomes.length === 0) return report;
  const wireIds = new Set<number>();
  for (const outcome of report.outcomes) {
    const wireId = Number(outcome.nodeId);
    if (Number.isInteger(wireId)) wireIds.add(wireId);
  }
  const nodeIds = source.nodeIdsOf(wireIds);
  return {
    outcomes: report.outcomes.map((outcome) => {
      const nodeId = nodeIds.get(Number(outcome.nodeId));
      return nodeId === undefined ? outcome : { ...outcome, nodeId };
    }),
  };
}
