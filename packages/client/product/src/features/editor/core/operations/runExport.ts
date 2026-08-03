import type { OperationResult } from '@repo/workspace/operations';
import type { ExportSetting } from '@repo/engine/nodes';
import type { ExportError, ExportResourceLimits } from '@repo/engine/export';
import { getNodeVisualBounds } from '@repo/engine/geometry';
import { serializeNodeToSvg } from '@repo/engine/svg-export';
import { notify } from '@repo/ui-kit/feedback/notify';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { readEditorExportChannel } from '@/features/editor/core/engine/editorExportCapability';
import { createTextGeometryProvider } from '@/features/editor/core/operations/textGeometryProvider';
import { saveFile } from '@/platform/saveFile';

export interface RunExportInput {
  nodeId: string;
  setting: ExportSetting;
}

/**
 * The default export resource-limit policy every export runs under.
 * The {@link ExportChannel} enforces these ceilings, but the UI passed
 * none — so exports were unbounded/uncancellable in practice. This constant is what
 * runExport hands the channel when a {@link ExportSetting.limits} override isn't
 * supplied, so an over-budget export now returns the typed `resource-limit` outcome
 * (never-silent) instead of OOM-ing or running forever.
 *
 *  - `maxPixels` — the render-core **4096² device-pixel** cap (16 777 216 px of
 *    surface area, `bounds × scale` on both axes). render-core already refuses a
 *    surface over 4096 px on either axis (`MAX_EXPORT_PX`); mirroring that area as a
 *    TS budget makes the same ceiling fail BEFORE any allocation (the per-axis cap
 *    stays a backstop). PDF is vector/resolution-independent, so this axis is only
 *    checked for the raster path (runExport passes `bounds` for png/jpg only).
 *  - `maxBytes` — a generous **256 MiB** cap on the encoded output. A worst-case
 *    4096² raster is ~67 MB uncompressed (encoders shrink it further), so 256 MiB
 *    clears any legitimate PNG/JPG/PDF while still catching a runaway encode.
 *  - `maxMs` — a **30 s** wall-clock timeout. Enforced on the native (Tauri) path,
 *    where it races a hung `export_node` IPC round-trip. The wasm bake is a
 *    budgeted job stepped across the engine's frames, so it is preemptible (an
 *    aborted signal drops it mid-flight) but carries no wall-clock ceiling of its
 *    own — a stepped job only advances when a frame runs, so bounding it by time
 *    needs a timer rather than the step loop. 30 s is generous for one large node
 *    on a slow device yet bounds a wedged host.
 */
export const DEFAULT_EXPORT_LIMITS: ExportResourceLimits = {
  maxPixels: 4096 * 4096,
  maxBytes: 256 * 1024 * 1024,
  maxMs: 30_000,
};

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
  format: 'png' | 'jpg' | 'pdf',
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
      return format === 'pdf'
        ? { code: 'pdf-failed', message: 'PDF export produced no document' }
        : { code: 'raster-failed', message: `${label} export produced no image` };
  }
}

/** `${name}${suffix}${@Nx if scale>1}.${format}`, name sanitized for a filename
 *  (matches common design-tool naming). The `@Nx` tag is RASTER-only — svg and pdf
 *  are resolution-independent, so a scale never enters their filename. */
function exportFilename(name: string, setting: ExportSetting): string {
  const isRaster = setting.format === 'png' || setting.format === 'jpg';
  const scaleTag = isRaster && setting.scale > 1 ? `@${setting.scale}x` : '';
  const extension = `.${setting.format}`;
  let stem = Array.from(`${name || 'export'}${setting.suffix}${scaleTag}`, (char) => {
    const code = char.codePointAt(0)!;
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || /[\\/:*?"<>|]/.test(char) ? '-' : char;
  }).join('')
    .replace(/\.{2,}/g, '-')
    .replace(/[. ]+$/g, '')
    .trim();
  if (!stem || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem)) stem = 'export';
  const maxStemBytes = 128 - new TextEncoder().encode(extension).length;
  let boundedStem = '';
  for (const char of stem) {
    if (new TextEncoder().encode(boundedStem + char).length > maxStemBytes) break;
    boundedStem += char;
  }
  stem = boundedStem.replace(/[. ]+$/g, '') || 'export';
  return `${stem}${extension}`;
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
 *                 the raster path; needs the render-core renderer (krilla lives
 *                 there), so no channel → `raster-unavailable`, `ok:false`.
 */
export async function runExport(input: RunExportInput): Promise<OperationResult<ExportPayload>> {
  try {
    return await runExportUnsafe(input);
  } catch (error) {
    console.error('runExport: export failed', error);
    notify('Export failed', { error: true });
    return { ok: false, error: { code: 'export-failed', message: error instanceof Error ? error.message : 'Export failed' } };
  }
}

async function runExportUnsafe(input: RunExportInput): Promise<OperationResult<ExportPayload>> {
  const { nodeId, setting } = input;
  const graph = requireGraph();
  const node = graph.getNode(nodeId);
  if (!node) {
    return { ok: false, error: { code: 'no-node', message: `Node ${nodeId} not found` } };
  }
  const filename = exportFilename(node.name, setting);

  if (setting.format === 'svg') {
    const { svg, report } = serializeNodeToSvg(graph, nodeId, {
      text: createTextGeometryProvider(graph),
      contentsOnly: setting.contentsOnly ?? true,
    });
    const save = await saveFile(svg, filename, MIME.svg);
    if (save !== 'saved') {
      return { ok: false, error: { code: save === 'failed' ? 'save-failed' : 'save-cancelled', message: `Export ${save}` } };
    }
    // Every non-`vector` outcome is a genuinely dropped feature (angular/diamond
    // gradient, backdrop blur, an unapplied blend mode, arrowheads, dropped image
    // attributes, unpositioned text) — surface the count (never-silent); the file
    // still downloads.
    const dropped = report.outcomes.filter((outcome) => outcome.kind !== 'vector').length;
    if (dropped > 0) {
      notify(`Exported ${filename} with ${dropped} approximation${dropped === 1 ? '' : 's'}`);
    }
    return { ok: true, data: { filename, svg } };
  }

  // png / jpg (raster) AND pdf (vector) all lower through the SAME render-core
  // export channel — one typed, never-silent path. SVG is the only format that
  // stays pure-engine (handled above).
  const channel = readEditorExportChannel();
  if (!channel) {
    // No active channel — the engine is not up yet. Every render-core export
    // (raster + PDF/krilla) genuinely needs the
    // render-core renderer.
    notify(`${setting.format.toUpperCase()} export needs the render-core renderer`, {
      error: true,
    });
    return {
      ok: false,
      error: { code: 'raster-unavailable', message: `${setting.format} export unavailable` },
    };
  }
  // The pixel budget is a RASTER concern — device px = `bounds × scale`. PDF is a
  // vector, resolution-independent export, so it carries NO bounds and the channel
  // skips the pixel ceiling for it (the byte + time ceilings still apply). Raster
  // hands the node's world visual bounds so the channel can reject an over-budget
  // surface BEFORE allocation.
  const isRaster = setting.format === 'png' || setting.format === 'jpg';
  let bounds: { width: number; height: number } | undefined;
  if (isRaster) {
    const visual = getNodeVisualBounds(graph, nodeId);
    bounds = { width: visual.width, height: visual.height };
  }

  // Both hosts resolve asynchronously: the wasm channel steps a budgeted job
  // across the engine's frames, the native (Tauri Metal) channel awaits the
  // `export_node` / `export_node_pdf` IPC round-trip. The channel is BOUNDED + never-silent: it
  // returns a typed `ExportResult`, so a failure names itself instead of a silent
  // null. Every export runs under the DEFAULT resource policy unless the setting
  // carries an explicit `limits` override.
  const result = await channel.exportNode(nodeId, {
    scale: setting.scale,
    format: setting.format,
    contentsOnly: setting.contentsOnly ?? true,
    bounds,
    limits: setting.limits ?? DEFAULT_EXPORT_LIMITS,
  });
  if (!result.ok) {
    // render-core IS active but the export didn't yield bytes — an unknown /
    // over-budget node, a cancellation, a hidden/degenerate root, or a dead native
    // host. A real failure, not "not implemented yet".
    const mapped = mapExportError(setting.format, result.error);
    notify(`${setting.format.toUpperCase()} export failed`, { error: true });
    return { ok: false, error: mapped };
  }
  const bytes = result.bytes;
  const save = await saveFile(bytes, filename, MIME[setting.format]);
  if (save !== 'saved') {
    return { ok: false, error: { code: save === 'failed' ? 'save-failed' : 'save-cancelled', message: `Export ${save}` } };
  }
  return { ok: true, data: { filename, bytes } };
}
