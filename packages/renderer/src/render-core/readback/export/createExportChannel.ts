import {
  exportError,
  exportOk,
  type ExportReport,
  type ExportResult,
} from '@repo/engine/export';
import { decodePdfExportReport } from './pdfReport';
import type {
  ExportRequest,
  ExportTicket,
  ExportTransport,
  TransportOutcome,
} from './ExportTransport';
import { planFrom, precheck, regionPlan, regionPrecheck } from './preflight';
import {
  EMPTY_REPORT,
  finishNodeExport,
  regionByteBudgetBlock,
} from './result';
import {
  DEFAULT_JPEG_QUALITY,
  EXPORT_FORMAT_CODE,
  type ExportChannel,
  type ExportNodeIdResolver,
  type ExportNodeOptions,
  type ExportRegionOptions,
  type ResolvedExportNode,
} from './types';

function outcomeError(outcome: Exclude<TransportOutcome, { kind: 'completed' }>): ExportResult {
  const report = outcome.reportJson === undefined
    ? EMPTY_REPORT
    : decodePdfExportReport(outcome.reportJson);
  switch (outcome.kind) {
    case 'cancelled':
      return exportError({ kind: 'cancelled' }, report);
    case 'failed':
      return exportError({ kind: 'failed', detail: outcome.detail }, report);
    case 'resource-limit':
      return exportError({ kind: 'resource-limit', limit: outcome.limit, detail: outcome.detail }, report);
    case 'rejected':
      return exportError({ kind: 'failed', detail: 'render-core rejected the export request' }, report);
  }
}

function failedSubmission(error: unknown): ExportResult {
  const detail = error instanceof Error ? error.message : String(error);
  return exportError({ kind: 'failed', detail: `render-core export submission failed: ${detail}` }, EMPTY_REPORT);
}

function runTicket(
  ticket: ExportTicket,
  signal: AbortSignal | undefined,
  maxMs: number | undefined,
  complete: (bytes: Uint8Array, report: ExportReport) => ExportResult,
): Promise<ExportResult> {
  return new Promise((resolve) => {
    let settled = false;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const finish = (result: ExportResult): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };
    const cancel = (result: ExportResult): void => {
      if (settled) return;
      if (!cancelled) {
        cancelled = true;
        try {
          ticket.cancel();
        } catch {
          // The caller's cancellation result remains authoritative even when a
          // disappearing host cannot acknowledge the best-effort cancellation.
        }
      }
      finish(result);
    };
    const onAbort = (): void => cancel(exportError({ kind: 'cancelled' }, EMPTY_REPORT));

    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
    if (!settled && maxMs !== undefined) {
      timer = setTimeout(
        () => cancel(exportError({
          kind: 'resource-limit',
          limit: 'time',
          detail: `exceeded maxMs ${maxMs}`,
        }, EMPTY_REPORT)),
        maxMs,
      );
    }

    ticket.result.then(
      (outcome) =>
        finish(
          outcome.kind === 'completed'
            ? complete(
                outcome.bytes,
                // The renderer's own record of what the conversion cost. Empty
                // for the raster formats, which lose nothing in conversion.
                outcome.reportJson === undefined
                  ? EMPTY_REPORT
                  : decodePdfExportReport(outcome.reportJson),
              )
            : outcomeError(outcome),
        ),
      (error) => finish(failedSubmission(error)),
    );
  });
}

function nodeRequest(source: ResolvedExportNode, opts: ExportNodeOptions): ExportRequest {
  if (opts.format === 'pdf') {
    return { kind: 'pdf', nodeId: source.id, contentsOnly: opts.contentsOnly ?? true };
  }
  return {
    kind: 'node',
    nodeId: source.id,
    scale: opts.scale,
    format: EXPORT_FORMAT_CODE[opts.format],
    quality: Math.round(opts.quality ?? DEFAULT_JPEG_QUALITY),
    contentsOnly: opts.contentsOnly ?? true,
  };
}

function regionRequest(opts: ExportRegionOptions): ExportRequest {
  return {
    kind: 'region',
    viewportX: opts.viewport.x,
    viewportY: opts.viewport.y,
    scale: opts.viewport.scale,
    width: opts.width,
    height: opts.height,
    dpr: opts.dpr,
    background: opts.background,
  };
}

export function createExportChannel(
  transport: ExportTransport,
  idResolver: ExportNodeIdResolver,
): ExportChannel {
  return {
    async exportNode(nodeId, opts) {
      const preflight = precheck(nodeId, opts, idResolver);
      if ('block' in preflight) return preflight.block;
      let ticket: ExportTicket;
      try {
        ticket = transport.submit(nodeRequest(preflight.source, opts));
      } catch (error) {
        return failedSubmission(error);
      }
      const signal = opts.format === 'pdf' ? undefined : opts.signal;
      const maxMs = opts.format === 'pdf' ? undefined : opts.limits?.maxMs;
      return runTicket(ticket, signal, maxMs, (bytes, report) =>
        finishNodeExport(
          nodeId,
          preflight.source,
          idResolver,
          bytes,
          planFrom(opts),
          opts.limits?.maxBytes,
          report,
        ),
      );
    },

    async exportRegion(opts) {
      const blocked = regionPrecheck(opts);
      if (blocked) return blocked;
      let ticket: ExportTicket;
      try {
        ticket = transport.submit(regionRequest(opts));
      } catch (error) {
        return failedSubmission(error);
      }
      return runTicket(ticket, opts.signal, opts.limits?.maxMs, (bytes) =>
        regionByteBudgetBlock(regionPlan(opts), bytes.length) ?? exportOk(bytes, EMPTY_REPORT),
      );
    },

    dispose() {
      transport.dispose();
    },
  };
}
