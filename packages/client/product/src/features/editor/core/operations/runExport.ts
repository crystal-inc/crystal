import { bindProductTracker } from '@/features/product-analytics/core/productAnalytics';
import type { CanvasSession } from '../workspace/canvasSession';
import type { OperationResult } from '@repo/workspace/operations';
import type { ExportSetting } from '@repo/engine/nodes';
import {
  rasterSizeError,
  resolveExportChannelTarget,
  resolveExportTarget,
  type ExportError,
  type ExportReport,
} from '@repo/engine/export';
import { serializeNodeToSvgWithImages } from '@repo/engine/svg-export';
import { notify } from '@repo/ui-kit/feedback/notify';
import { createTextGeometryProvider } from '@/features/editor/core/operations/textGeometryProvider';
import { svgExportSceneContext } from '@/features/editor/core/operations/svgExportSceneContext';
import {
  DEFAULT_EXPORT_LIMITS,
  rasterExportLimits,
} from '@/features/editor/core/operations/exportPolicy';
import { saveFile } from '@/platform/saveFile';
import { exportFilename } from './exportFilename';
import { resolveExportChannel, resolveExportSource } from './exportSource';
import { effectiveExportReader } from './effectiveExportReader';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { fromWorkspaceRenderScope, print } from '@repo/crystal-format';
import {
  detachedRenderDeps,
  renderDetached,
} from '@/features/detached-render/renderDetached';
import { readWorkspaceDocumentImage } from '@/features/workspace-runtime/workspaceDocumentReferences';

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
 * What a person can change when the size of a picture is what ends its export;
 * `null` for every other error.
 */
function sizeAdvice(
  format: ExportSetting['format'],
  error: ExportError,
): string | null {
  if (error.kind !== 'resource-limit') return null;
  if (error.limit === 'sides' && format === 'jpg')
    return 'JPG max size is 65,500 px';
  return error.limit === 'pixels' || error.limit === 'sides' || error.fileBytes
    ? 'Export is too large, try a smaller scale'
    : null;
}

/**
 * Map a render-core-export {@link ExportError} to this op's `OperationResult` code +
 * user copy. Never-silent: every failure names itself (a dead renderer, an aborted
 * export, a resource ceiling, a hard failure). There is no silent empty file. The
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
        message:
          (format === 'pdf' ? null : sizeAdvice(format, error)) ??
          `${label} export exceeded its ${error.limit} limit`,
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
 * (a browser download on web, the native save dialog + fs write under Tauri:
 * layer E, the point of the feature). Not a scene mutation: export is a READ, so
 * there is no `doc.atomic` / undo entry.
 *
 *  - `svg`      → X1 pure-engine serializer (`serializeNodeToSvg`) with the product's
 *                 `TextGeometryProvider`; downloads the SVG text. Lossy conversions
 *                 (angular gradients, backdrop blur, …) are surfaced via `notify`
 *                 (never-silent), the file still downloads.
 *  - `png`/`jpg`→ X2 render-core offscreen raster via the active export channel.
 *                 A typed `ExportError` (no live render-core channel registered /
 *                 unknown id / too large / cancellation) reports via `notify` and
 *                 returns `ok:false`, never a truncated/empty file.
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
  options: ProduceExportOptions = {},
): Promise<OperationResult<ExportPayload>> {
  const track = bindProductTracker();
  try {
    const result = await runExportUnsafe(input, canvas, options);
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
  canvas: CanvasSession | undefined,
  options: ProduceExportOptions,
): Promise<OperationResult<ExportPayload>> {
  const produced = await produceExport(input, canvas, {
    ...options,
    notice: options.notice ?? notifyExportError,
  });
  if (!produced.ok || !produced.data)
    return {
      ok: false,
      ...(produced.error ? { error: produced.error } : {}),
    };
  const file = produced.data;
  const { filename, mimeType, report } = file;
  const data = file.svg ?? file.bytes!;
  const save = await saveFile(data, filename, mimeType);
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
  // attributes, unpositioned text): surface the count; the file still saves.
  notifyApproximations(filename, report);
  return {
    ok: true,
    data:
      file.svg !== undefined
        ? { filename, svg: file.svg }
        : { filename, bytes: file.bytes! },
  };
}

export function notifyExportError(message: string): void {
  notify(message, { severity: 'error' });
}

/** What {@link produceExport} made, before anything is saved. */
export interface ProducedExport {
  filename: string;
  mimeType: string;
  svg?: string;
  bytes?: Uint8Array;
  /** What the format could not express; `vector` outcomes are faithful. */
  report: ExportReport;
}

export interface ProduceExportOptions {
  /** Filename chosen when a batch was requested. */
  filename?: string;
  /** Told, in user copy, why a failure happened (the editor shows a toast). */
  notice?: (message: string) => void;
  /**
   * Export from this page of `doc` instead of a canvas: SVG serializes the page's own graph,
   * every other format is drawn by a detached render (`renderDetached`), so nothing needs to
   * be on screen and no view changes. `signal` gives the render up.
   */
  page?: {
    readonly doc: WorkspaceDoc;
    readonly graph: SceneGraph;
    readonly signal?: AbortSignal;
  };
}

/**
 * EXPORT one node in one format and hand back the encoded file without saving
 * it: the half of {@link runExport} that every export consumer shares (the
 * export panel saves it, an agent tool returns it). A READ: no undo entry.
 */
export async function produceExport(
  input: RunExportInput,
  canvas?: CanvasSession,
  options: ProduceExportOptions = {},
): Promise<OperationResult<ProducedExport>> {
  const notice = options.notice ?? (() => {});
  const { nodeId, setting } = input;
  const { doc, canonicalGraph, graph } = options.page
    ? {
        doc: options.page.doc,
        canonicalGraph: options.page.graph,
        graph: effectiveExportReader(options.page.doc, options.page.graph),
      }
    : resolveExportSource(canvas);
  const node = graph.getNode(nodeId);
  if (!node) {
    return {
      ok: false,
      error: { code: 'no-node', message: `Node ${nodeId} not found` },
    };
  }
  const filename = options.filename ?? exportFilename(node.name, setting);

  if (setting.format !== 'svg' && options.page) {
    if (setting.format !== 'pdf') {
      const contentsOnly = setting.contentsOnly ?? true;
      const bounds = resolveExportTarget(graph, nodeId, contentsOnly);
      const error =
        bounds &&
        rasterSizeError(
          {
            format: setting.format,
            scale: setting.scale,
            contentsOnly,
            transparentBackground: setting.format === 'png',
            limits: setting.limits ?? DEFAULT_EXPORT_LIMITS,
          },
          bounds,
        );
      if (error) {
        const mapped = mapExportError(setting.format, error);
        notice(mapped.message);
        return { ok: false, error: mapped };
      }
    }
    return produceDetachedExport(input, filename, options.page, notice);
  }

  if (setting.format === 'svg') {
    const result = await serializeNodeToSvgWithImages(
      graph,
      nodeId,
      {
        text: createTextGeometryProvider(
          graph,
          canvas && !options.page ? canvas.getTextLayoutSource() : undefined,
        ),
        contentsOnly: setting.contentsOnly ?? true,
        scene: svgExportSceneContext(doc, canonicalGraph),
      },
      (key) => doc?.loadImage(key) ?? null,
    );
    if (!result.ok) {
      const mapped = mapExportError('svg', result.error);
      notice('SVG export failed');
      return { ok: false, error: mapped };
    }
    const { svg, report } = result;
    return { ok: true, data: { filename, mimeType: MIME.svg, svg, report } };
  }

  // png / jpg (raster) AND pdf (vector) all lower through the SAME render-core
  // export channel: one typed, never-silent path. SVG is the only format that
  // stays pure-engine (handled above).
  const channel = resolveExportChannel(canvas);
  if (!channel) {
    // No active channel: the engine is not up yet. Every render-core export
    // (raster + PDF/krilla) genuinely needs the
    // render-core renderer.
    notice(
      `${setting.format.toUpperCase()} export needs the render-core renderer`,
    );
    return {
      ok: false,
      error: {
        code: 'renderer-unavailable',
        message: `${setting.format} export unavailable`,
      },
    };
  }
  // The pixel budget is a RASTER concern: device px = `bounds × scale`. PDF is a
  // vector, resolution-independent export, so it carries NO bounds and the channel
  // skips the pixel ceiling for it (only its encoded byte ceiling applies). Raster
  // hands the node's world visual bounds so the channel can reject an over-budget
  // picture BEFORE any work.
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
  const requestedLimits =
    setting.limits ??
    (isRaster
      ? rasterExportLimits(bounds, setting.scale)
      : DEFAULT_EXPORT_LIMITS);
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
    // render-core IS active but the export didn't yield bytes: an unknown /
    // over-budget node, a cancellation, a hidden/degenerate root, or a dead native
    // host. A real failure, not "not implemented yet".
    const mapped = mapExportError(setting.format, result.error);
    notice(
      (isRaster ? sizeAdvice(setting.format, result.error) : null) ??
        `${setting.format.toUpperCase()} export failed`,
    );
    return { ok: false, error: mapped };
  }
  return {
    ok: true,
    data: {
      filename,
      mimeType: MIME[setting.format],
      bytes: result.bytes,
      report: result.report,
    },
  };
}

/**
 * A PNG, JPG or PDF of a node of a page no canvas has to show, drawn by a detached render of
 * that node's design: the same scene, fonts, images and canonical layout a look draws, in a
 * render-core of its own, off the editor's thread when the host has a worker.
 */
async function produceDetachedExport(
  { nodeId, setting }: RunExportInput,
  filename: string,
  page: NonNullable<ProduceExportOptions['page']>,
  notice: (message: string) => void,
): Promise<OperationResult<ProducedExport>> {
  const format = setting.format;
  if (format === 'svg') throw new Error('SVG is serialized, not rendered');
  const result = await renderDetached(
    {
      op: 'export',
      documentId: page.doc.id,
      crystal: print(
        fromWorkspaceRenderScope(page.doc, {
          rootIds: [nodeId],
          // An old document can hold the same id on another page too.
          pageId: page.doc
            .getPages()
            .find(({ sceneGraph }) => sceneGraph === page.graph)?.id,
        }),
      ),
      rootId: nodeId,
      format,
      scale: setting.scale,
      contentsOnly: setting.contentsOnly ?? true,
    },
    detachedRenderDeps({
      images: async (key) =>
        (await readWorkspaceDocumentImage(page.doc, key)) ?? undefined,
      ...(page.signal ? { signal: page.signal } : {}),
    }),
  );
  if (!result.ok) {
    notice(`${format.toUpperCase()} export failed`);
    return {
      ok: false,
      error: {
        code:
          result.reason === 'renderer-unavailable'
            ? 'renderer-unavailable'
            : result.reason === 'too-large'
              ? 'export-resource-limit'
              : format === 'pdf'
                ? 'pdf-failed'
                : 'raster-failed',
        message: result.detail,
      },
    };
  }
  return {
    ok: true,
    data: {
      filename,
      mimeType: MIME[format],
      bytes: result.bytes,
      report: result.report,
    },
  };
}

/**
 * Say what the export cost, when it cost anything.
 *
 * Every non-`vector` outcome is a real fidelity loss the emitter chose to
 * record: a frosted panel that could not be expressed, an effect baked to
 * pixels, an instance that could not stay vector. The file still saves; what is
 * not acceptable is the user discovering the loss by opening the file, which is
 * the standing complaint against tools that drop a blur from a PDF in silence.
 *
 * Both export paths report through here, so a loss reads the same whichever
 * produced it: the never-silent contract stated once.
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
