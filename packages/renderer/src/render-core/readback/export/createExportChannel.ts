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
  attributeReport,
  finishNodeExport,
  byteBudgetBlock,
  regionByteBudgetBlock,
} from './result';
import {
  DEFAULT_JPEG_QUALITY,
  EXPORT_FORMAT_CODE,
  type ExportChannel,
  type ExportNodeIdResolver,
  type ExportNodeOptions,
  type ExportPreparation,
  type ExportRegionOptions,
  type ResolvedExportNode,
} from './types';

function outcomeError(
  outcome: Exclude<TransportOutcome, { kind: 'completed' }>,
): ExportResult {
  const report =
    outcome.reportJson === undefined
      ? EMPTY_REPORT
      : decodePdfExportReport(outcome.reportJson);
  switch (outcome.kind) {
    case 'cancelled':
      return exportError({ kind: 'cancelled' }, report);
    case 'failed':
      return exportError({ kind: 'failed', detail: outcome.detail }, report);
    case 'resource-limit':
      return exportError(
        {
          kind: 'resource-limit',
          limit: outcome.limit,
          ...(outcome.fileBytes && { fileBytes: true as const }),
          detail: outcome.detail,
        },
        report,
      );
    case 'rejected':
      return exportError(
        { kind: 'failed', detail: 'render-core rejected the export request' },
        report,
      );
  }
}

function failedSubmission(error: unknown): ExportResult {
  const detail = error instanceof Error ? error.message : String(error);
  return exportError(
    {
      kind: 'failed',
      detail: `render-core export submission failed: ${detail}`,
    },
    EMPTY_REPORT,
  );
}

function runTicket(
  start: (signal: AbortSignal) => ExportTicket | Promise<ExportTicket>,
  lifetime: AbortSignal,
  turns: Set<() => void> | undefined,
  signal: AbortSignal | undefined,
  maxMs: number | undefined,
  complete: (bytes: Uint8Array, report: ExportReport) => ExportResult,
): Promise<ExportResult> {
  return new Promise((resolve) => {
    const preparation = new AbortController();
    let ticket: ExportTicket | undefined;
    let settled = false;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      if (turns) {
        const active = turns.values().next().value === startTimer;
        turns.delete(startTimer);
        if (active) turns.values().next().value?.();
      }
      signal?.removeEventListener('abort', onAbort);
      lifetime.removeEventListener('abort', onAbort);
    };
    const finish = (result: ExportResult): void => {
      if (settled) return;
      settled = true;
      preparation.abort();
      cleanup();
      resolve(result);
    };
    const cancel = (result: ExportResult): void => {
      if (settled) return;
      preparation.abort();
      if (ticket && !cancelled) {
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
    const onAbort = (): void =>
      cancel(exportError({ kind: 'cancelled' }, EMPTY_REPORT));

    const startTimer = (): void => {
      if (settled || maxMs === undefined) return;
      timer = setTimeout(
        () =>
          cancel(
            exportError(
              {
                kind: 'resource-limit',
                limit: 'time',
                detail: `exceeded maxMs ${maxMs}`,
              },
              EMPTY_REPORT,
            ),
          ),
        maxMs,
      );
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    lifetime.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted || lifetime.aborted) onAbort();
    startTimer();

    const accept = (accepted: ExportTicket): void => {
      ticket = accepted;
      if (settled) {
        try {
          ticket.cancel();
        } catch {
          /* Best-effort late cancellation. */
        }
        void ticket.result.catch(() => undefined);
        return;
      }
      // Submit immediately to pin the scene. Only the front raster spends
      // its time budget while the host works through the accepted requests.
      if (turns?.size && timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      turns?.add(startTimer);
      ticket.result.then(
        (outcome) => {
          if (outcome.kind !== 'completed') {
            finish(outcomeError(outcome));
            return;
          }
          const result = complete(
            outcome.bytes,
            outcome.reportJson === undefined
              ? EMPTY_REPORT
              : decodePdfExportReport(outcome.reportJson),
          );
          finish(
            result.ok && outcome.geometry
              ? { ...result, geometry: outcome.geometry }
              : result,
          );
        },
        (error) => finish(failedSubmission(error)),
      );
    };
    if (settled) return;
    try {
      const started = start(preparation.signal);
      if (started instanceof Promise) {
        void started.then(accept, (error) => finish(failedSubmission(error)));
      } else accept(started);
    } catch (error) {
      finish(failedSubmission(error));
    }
  });
}

function nodeRequest(
  source: ResolvedExportNode,
  opts: ExportNodeOptions,
): ExportRequest {
  if (opts.format === 'pdf') {
    return {
      kind: 'pdf',
      nodeId: source.id,
      contentsOnly: opts.contentsOnly ?? true,
    };
  }
  return {
    kind: 'node',
    nodeId: source.id,
    scale: opts.scale,
    format: EXPORT_FORMAT_CODE[opts.format],
    quality: Math.round(opts.quality ?? DEFAULT_JPEG_QUALITY),
    contentsOnly: opts.contentsOnly ?? true,
    ...(opts.time !== undefined && { timeS: opts.time }),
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
    ...(opts.format && { format: opts.format }),
    ...(opts.textWorkingBytes !== undefined && {
      textWorkingBytes: opts.textWorkingBytes,
    }),
  };
}

export function createExportChannel(
  transport: ExportTransport,
  idResolver: ExportNodeIdResolver,
  prepare?: ExportPreparation,
): ExportChannel {
  const lifetime = new AbortController();
  const rasterTurns = new Set<() => void>();
  const submit = (
    request: ExportRequest,
    signal: AbortSignal,
    validate?: () => void,
  ): ExportTicket => {
    if (signal.aborted || lifetime.signal.aborted)
      throw new Error('export admission cancelled');
    return transport.submit(request, validate);
  };
  return {
    async exportNode(nodeId, opts) {
      const preflight = precheck(nodeId, opts, idResolver);
      if ('block' in preflight) return preflight.block;
      const signal = opts.format === 'pdf' ? undefined : opts.signal;
      const maxMs = opts.format === 'pdf' ? undefined : opts.limits?.maxMs;
      return runTicket(
        (admissionSignal) => {
          let validate: (() => void) | undefined;
          const admit = (): ExportTicket => {
            if (admissionSignal.aborted)
              throw new Error('export admission cancelled');
            const current = idResolver(nodeId);
            if (
              current?.id !== preflight.source.id ||
              !Object.is(current.generation, preflight.source.generation)
            )
              throw new Error('export source changed during preparation');
            return submit(
              nodeRequest(preflight.source, opts),
              admissionSignal,
              validate,
            );
          };
          return prepare
            ? prepare(admissionSignal, nodeId).then((prepared) => {
                validate = prepared ?? undefined;
                validate?.();
                return admit();
              })
            : admit();
        },
        lifetime.signal,
        opts.format === 'pdf' ? undefined : rasterTurns,
        signal,
        maxMs,
        (bytes, report) =>
          finishNodeExport(
            nodeId,
            preflight.source,
            idResolver,
            bytes,
            planFrom(opts),
            opts.limits?.maxBytes,
            attributeReport(report, preflight.source),
          ),
      );
    },

    async exportSelection(nodeIds, opts) {
      if (
        nodeIds.length === 0 ||
        nodeIds.length > 32 ||
        new Set(nodeIds).size !== nodeIds.length
      )
        return exportError(
          {
            kind: 'failed',
            detail: 'selection must contain 1 to 32 distinct roots',
          },
          EMPTY_REPORT,
        );
      // Keep the request immutable even if the caller later changes its input array.
      if (opts.format === 'rgba' || opts.time !== undefined)
        return exportError(
          {
            kind: 'failed',
            detail:
              'selection export does not support raw pixels or a program time',
          },
          EMPTY_REPORT,
        );
      const previewWindow =
        opts.previewWindow && ([...opts.previewWindow] as const);
      if (
        previewWindow &&
        (opts.contentsOnly !== false ||
          opts.format !== 'png' ||
          previewWindow.length !== 4 ||
          previewWindow.some(
            (value) =>
              !Number.isInteger(value) ||
              value < -2147483648 ||
              value > 2147483647,
          ) ||
          previewWindow[2] <= 0 ||
          previewWindow[3] <= 0)
      )
        return exportError(
          { kind: 'failed', detail: 'invalid fitted selection window' },
          EMPTY_REPORT,
        );
      const roots = [...nodeIds];
      const sources: ResolvedExportNode[] = [];
      for (const nodeId of roots) {
        const checked = precheck(nodeId, opts, idResolver);
        if ('block' in checked) return checked.block;
        sources.push(checked.source);
      }
      const sourcesCurrent = (): boolean =>
        roots.every((nodeId, index) => {
          const current = idResolver(nodeId);
          const source = sources[index]!;
          return (
            current?.id === source.id &&
            Object.is(current.generation, source.generation)
          );
        });
      return runTicket(
        (admissionSignal) => {
          let validate: (() => void) | undefined;
          const validateSelection = (): void => {
            validate?.();
            if (!sourcesCurrent())
              throw new Error('export source changed during preparation');
          };
          const admit = (): ExportTicket => {
            validateSelection();
            return submit(
              {
                kind: 'selection',
                nodeIds: sources.map((source) => source.id),
                scale: opts.scale,
                format: EXPORT_FORMAT_CODE[opts.format],
                quality: Math.round(opts.quality ?? DEFAULT_JPEG_QUALITY),
                contentsOnly: opts.contentsOnly ?? true,
                ...(previewWindow && { previewWindow }),
              },
              admissionSignal,
              validateSelection,
            );
          };
          // Preparation without an individual node waits for the whole scene's resources once.
          return prepare
            ? prepare(admissionSignal).then((prepared) => {
                validate = prepared ?? undefined;
                return admit();
              })
            : admit();
        },
        lifetime.signal,
        rasterTurns,
        opts.signal,
        opts.limits?.maxMs,
        (bytes, report) =>
          sourcesCurrent()
            ? (byteBudgetBlock(
                planFrom(opts),
                bytes.length,
                opts.limits?.maxBytes,
              ) ?? exportOk(bytes, report))
            : exportError(
                {
                  kind: 'failed',
                  detail: 'interned id changed mid-export (page-switch race)',
                },
                EMPTY_REPORT,
              ),
      );
    },

    async exportRegion(opts) {
      const blocked = regionPrecheck(opts);
      if (blocked) return blocked;
      return runTicket(
        (signal) => {
          let validate: (() => void) | undefined;
          const admit = () => submit(regionRequest(opts), signal, validate);
          return prepare
            ? prepare(signal, undefined, opts).then((prepared) => {
                validate = prepared ?? undefined;
                validate?.();
                return admit();
              })
            : admit();
        },
        lifetime.signal,
        rasterTurns,
        opts.signal,
        opts.limits?.maxMs,
        (bytes, report) =>
          regionByteBudgetBlock(regionPlan(opts), bytes.length) ??
          exportOk(bytes, report),
      );
    },

    dispose() {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      transport.dispose();
    },
  };
}
