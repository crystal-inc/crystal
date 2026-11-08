import { bindProductTracker } from '@/features/product-analytics/core/productAnalytics';
import { effectiveSceneGraph } from '@repo/renderer';
import type { CanvasSession } from '../workspace/canvasSession';
import type { OperationResult } from '@repo/workspace/operations';
import { nodeImageKeys, type ExportSetting } from '@repo/engine/nodes';
import { encodeImageDataUrl } from '@repo/shared';
import {
  resolveExportChannelTarget,
  type ExportError,
  type ExportReport,
} from '@repo/engine/export';
import { serializeNodeToSvg } from '@repo/engine/svg-export';
import { notify } from '@repo/ui-kit/feedback/notify';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { readEditorExportChannel } from '@/features/editor/core/engine/editorExportCapability';
import { createTextGeometryProvider } from '@/features/editor/core/operations/textGeometryProvider';
import { svgExportSceneContext } from '@/features/editor/core/operations/svgExportSceneContext';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { DEFAULT_EXPORT_LIMITS } from '@/features/editor/core/operations/exportPolicy';
import { effectiveExportReader } from './effectiveExportReader';
import { saveFile } from '@/platform/saveFile';
import { exportFilename } from './exportFilename';

export interface RunExportInput {
  nodeId: string;
  setting: ExportSetting;
}

/** What a successful export produced (returned for the caller / tests; the file
 *  is already saved by the time this resolves). Exactly one of
 *  `svg` / `bytes` is set. */
export interface ExportPayload {
  filename: string;
  svg?: string;
  bytes?: Uint8Array;
}

const MIME: Record<ExportSetting['format'], string> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  pdf: 'application/pdf',
};

/**
 * Map a render-core-export {@link ExportError} to this op's `OperationResult` code +
 * user copy. Never-silent: every failure names itself (a dead renderer, an aborted
 * export, a resource ceiling, a hard failure) — there is no silent empty file. The
 * `failed` code is format-specific (`raster-failed` for png/jpg, `pdf-failed` for
 * pdf) so a caller can tell the raster and vector paths apart.
 */
function mapExportError(
  format: 'svg' | 'png' | 'jpg' | 'pdf',
  error: ExportError,
): { code: string; message: string } {
  const label = format.toUpperCase();
  switch (error.kind) {
    case 'cancelled':
      return { code: 'export-cancelled', message: `${label} export cancelled` };
    case 'resource-limit':
      return {
        code: 'export-resource-limit',
        message: `${label} export exceeded its ${error.limit} limit`,
      };
    case 'failed':
      return format === 'svg'
        ? { code: 'export-failed', message: 'SVG export produced no document' }
        : format === 'pdf'
          ? { code: 'pdf-failed', message: 'PDF export produced no document' }
          : {
              code: 'raster-failed',
              message: `${label} export produced no image`,
            };
  }
}

/**
 * EXPORT one node in one format, then save the file via the host-aware `saveFile`
 * (a browser download on web, the native save dialog + fs write under Tauri —
 * layer E, the point of the feature). Not a scene mutation — export is a READ, so
 * there is no `doc.atomic` / undo entry.
 *
 *  - `svg`      → X1 pure-engine serializer (`serializeNodeToSvg`) with the product's
 *                 `TextGeometryProvider`; downloads the SVG text. Lossy conversions
 *                 (angular gradients, backdrop blur, …) are surfaced via `notify`
 *                 (never-silent), the file still downloads.
 *  - `png`/`jpg`→ X2 render-core offscreen raster via the active export channel.
 *                 A typed `ExportError` (no live render-core channel registered /
 *                 unknown id / over-cap / cancellation) reports via `notify` and
 *                 returns `ok:false` — never a truncated/empty file.
 *  - `pdf`      → the render-core vector PDF (krilla) through the same
 *                 export channel (`export_node_pdf`). Same never-silent contract as
 *                 the raster path, and the same one the SVG path keeps: the
 *                 emitter's degradation report travels back with the bytes and
 *                 every non-vector outcome is surfaced via `notify`. Needs the
 *                 render-core renderer (krilla lives there), so no channel →
 *                 `renderer-unavailable`, `ok:false`.
 */
export async function runExport(
  input: RunExportInput,
  canvas?: CanvasSession,
): Promise<OperationResult<ExportPayload>> {
  const track = bindProductTracker();
  try {
    const result = await runExportUnsafe(input, canvas);
    track({
      type: 'output',
      kind: 'export',
      status: result.ok
        ? 'succeeded'
        : result.error?.code.includes('cancel')
          ? 'cancelled'
          : 'failed',
    });
    return result;
  } catch (error) {
    console.error('runExport: export failed', error);
    track({ type: 'error', code: 'export' });
    track({ type: 'output', kind: 'export', status: 'failed' });
    notify('Export failed', { severity: 'error' });
    return {
      ok: false,
      error: {
        code: 'export-failed',
        message: error instanceof Error ? error.message : 'Export failed',
      },
    };
  }
}

async function runExportUnsafe(
  input: RunExportInput,
  canvas?: CanvasSession,
): Promise<OperationResult<ExportPayload>> {
  const { nodeId, setting } = input;
  const doc = canvas?.document ?? getCurrentDoc();
  const canonicalGraph = canvas?.binding.getGraph() ?? requireGraph();
  const graph = canvas?.getLocalScene()
    ? effectiveSceneGraph(canonicalGraph, canvas.getLocalScene()!)
    : effectiveExportReader(doc, canonicalGraph);
  const node = graph.getNode(nodeId);
  if (!node) {
    return {
      ok: false,
      error: { code: 'no-node', message: `Node ${nodeId} not found` },
    };
  }
  const filename = exportFilename(node.name, setting);

  if (setting.format === 'svg') {
    const images = new Map<string, string>();
    if (doc) {
      const keys = new Set(
        [...graph.getAllNodes().values()].flatMap(nodeImageKeys),
      );
      await Promise.all(
        [...keys].map(async (key) => {
          const bytes = await doc.loadImage(key);
          if (bytes) images.set(key, encodeImageDataUrl(bytes));
        }),
      );
    }
    const result = serializeNodeToSvg(graph, nodeId, {
      image: (hash) => images.get(hash) ?? null,
      text: createTextGeometryProvider(
        graph,
        canvas ? canvas.getTextLayoutSource() : undefined,
      ),
      contentsOnly: setting.contentsOnly ?? true,
      scene: svgExportSceneContext(doc, canonicalGraph),
    });
    if (!result.ok) {
      const mapped = mapExportError('svg', result.error);
      notify('SVG export failed', { severity: 'error' });
      return { ok: false, error: mapped };
    }
    const { svg, report } = result;
    const save = await saveFile(svg, filename, MIME.svg);
    if (save !== 'saved') {
      return {
        ok: false,
        error: {
          code: save === 'failed' ? 'save-failed' : 'save-cancelled',
          message: `Export ${save}`,
        },
      };
    }
    // Every non-`vector` outcome is a genuinely dropped feature (angular/diamond
    // gradient, backdrop blur, an unapplied blend mode, endpoints, dropped image
    // attributes, unpositioned text) — surface the count; the file still
    // downloads.
    notifyApproximations(filename, report);
    return { ok: true, data: { filename, svg } };
  }

  // png / jpg (raster) AND pdf (vector) all lower through the SAME render-core
  // export channel — one typed, never-silent path. SVG is the only format that
  // stays pure-engine (handled above).
  const channel = canvas
    ? canvas.getExportChannel()
    : readEditorExportChannel();
  if (!channel) {
    // No active channel — the engine is not up yet. Every render-core export
    // (raster + PDF/krilla) genuinely needs the
    // render-core renderer.
    notify(
      `${setting.format.toUpperCase()} export needs the render-core renderer`,
      {
        severity: 'error',
      },
    );
    return {
      ok: false,
      error: {
        code: 'renderer-unavailable',
        message: `${setting.format} export unavailable`,
      },
    };
  }
  // The pixel budget is a RASTER concern — device px = `bounds × scale`. PDF is a
  // vector, resolution-independent export, so it carries NO bounds and the channel
  // skips the pixel ceiling for it (only its encoded byte ceiling applies). Raster
  // hands the node's world visual bounds so the channel can reject an over-budget
  // surface BEFORE allocation.
  const isRaster = setting.format === 'png' || setting.format === 'jpg';
  const requestedContentsOnly = setting.contentsOnly ?? true;
  let bounds: { width: number; height: number } | undefined;
  let contentsOnly = requestedContentsOnly;
  if (isRaster || setting.format === 'pdf') {
    const resolved = resolveExportChannelTarget(
      graph,
      nodeId,
      requestedContentsOnly,
      isRaster,
    );
    if (!resolved) {
      return {
        ok: false,
        error: { code: 'no-node', message: `Node ${nodeId} not found` },
      };
    }
    bounds = resolved.bounds;
    contentsOnly = resolved.contentsOnly;
  }

  // Both hosts resolve asynchronously: web steps a budgeted job across frames,
  // while native awaits an addressed request outside the ordered frame lane.
  // The channel is BOUNDED + never-silent: it
  // returns a typed `ExportResult`, so a failure names itself instead of a silent
  // null. Every export runs under the DEFAULT resource policy unless the setting
  // carries an explicit `limits` override.
  const requestedLimits = setting.limits ?? DEFAULT_EXPORT_LIMITS;
  const result = await (setting.format === 'pdf'
    ? channel.exportNode(nodeId, {
        scale: setting.scale,
        format: 'pdf',
        contentsOnly,
        limits:
          requestedLimits.maxBytes === undefined
            ? undefined
            : { maxBytes: requestedLimits.maxBytes },
      })
    : channel.exportNode(nodeId, {
        scale: setting.scale,
        format: setting.format,
        contentsOnly,
        bounds,
        limits: requestedLimits,
      }));
  if (!result.ok) {
    // render-core IS active but the export didn't yield bytes — an unknown /
    // over-budget node, a cancellation, a hidden/degenerate root, or a dead native
    // host. A real failure, not "not implemented yet".
    const mapped = mapExportError(setting.format, result.error);
    notify(`${setting.format.toUpperCase()} export failed`, {
      severity: 'error',
    });
    return { ok: false, error: mapped };
  }
  const bytes = result.bytes;
  const save = await saveFile(bytes, filename, MIME[setting.format]);
  if (save !== 'saved') {
    return {
      ok: false,
      error: {
        code: save === 'failed' ? 'save-failed' : 'save-cancelled',
        message: `Export ${save}`,
      },
    };
  }
  notifyApproximations(filename, result.report);
  return { ok: true, data: { filename, bytes } };
}

/**
 * Say what the export cost, when it cost anything.
 *
 * Every non-`vector` outcome is a real fidelity loss the emitter chose to
 * record — a frosted panel that could not be expressed, an effect baked to
 * pixels, an instance that could not stay vector. The file still saves; what is
 * not acceptable is the user discovering the loss by opening the file, which is
 * the standing complaint against tools that drop a blur from a PDF in silence.
 *
 * Both export paths report through here, so a loss reads the same whichever
 * produced it — the never-silent contract stated once.
 */
function notifyApproximations(filename: string, report: ExportReport): void {
  const dropped = report.outcomes.filter(
    (outcome) => outcome.kind !== 'vector',
  ).length;
  if (dropped === 0) return;
  notify(
    `Exported ${filename} with ${dropped} approximation${dropped === 1 ? '' : 's'}`,
    { severity: 'warning' },
  );
}
