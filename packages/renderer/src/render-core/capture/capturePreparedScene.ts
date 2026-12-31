import type { CandidateRenderDiagnosticV1 } from '../candidateRenderContracts';
import type {
  ExportElementOutcome,
  ExportError,
  ExportReport,
  ExportResult,
  RasterExportGeometry,
} from '@repo/engine/export';
import type {
  ExportChannel,
  ExportRegionOptions,
} from '../readback/ExportChannel';
import type { SceneRasterizerViewportV1 } from '../SceneRasterizer';
import type { DetachedPngComposer } from '../browserCandidateRuntime/detachedPngComposer';
import { CANDIDATE_RENDER_LIMITS } from '../candidateRenderLimits';
import type { RasterDeviceSize, RasterOutput } from './rasterOutput';

export function reportDiagnostics(
  report: ExportReport,
): readonly CandidateRenderDiagnosticV1[] {
  return Object.freeze(
    report.outcomes
      .filter(
        (
          outcome,
        ): outcome is Exclude<ExportElementOutcome, { kind: 'vector' }> =>
          outcome.kind !== 'vector',
      )
      .map((outcome) =>
        Object.freeze({
          kind: 'lossy-rendering' as const,
          feature: outcome.reason.code,
          nodeId: outcome.nodeId,
        }),
      ),
  );
}

interface SelectionCapture {
  readonly kind: 'selection';
  readonly channel: Pick<ExportChannel, 'exportSelection'>;
  readonly composer: DetachedPngComposer;
  readonly rootIds: readonly string[];
  readonly viewport: SceneRasterizerViewportV1;
  readonly signal: AbortSignal;
  readonly remainingMs: number;
  readonly deviceSize?: RasterDeviceSize;
  /** Device-space origin of a borrowed scene. The scene and export geometry stay untouched. */
  readonly origin?: Pick<RasterExportGeometry, 'deviceLeft' | 'deviceTop'>;
}

interface RegionCapture {
  readonly kind: 'region';
  readonly channel: Pick<ExportChannel, 'exportRegion'>;
  readonly options: ExportRegionOptions;
  readonly signal: AbortSignal;
}

export type PreparedSceneCapture = SelectionCapture | RegionCapture;

/** Preserve a failed ticket across the asynchronous capture boundary. */
export class CaptureExportError extends Error {
  readonly exportError: ExportError;

  constructor(error: ExportError) {
    const detail = 'detail' in error ? error.detail : undefined;
    super(`Content export failed: ${error.kind}. ${detail ?? ''}`);
    this.exportError = error;
  }
}

function requireExport(
  result: ExportResult,
): asserts result is Extract<ExportResult, { ok: true }> {
  if (!result.ok) throw new CaptureExportError(result.error);
}

/** Capture an already prepared source. Never installs a scene, moves a camera, or owns the host. */
export function capturePreparedScene(
  input: SelectionCapture,
): Promise<RasterOutput & { readonly mimeType: 'image/png' }>;
export function capturePreparedScene(
  input: RegionCapture & { readonly options: { format?: 'jpg' } },
): Promise<RasterOutput & { readonly mimeType: 'image/jpeg' }>;
export function capturePreparedScene(
  input: PreparedSceneCapture,
): Promise<RasterOutput>;
export async function capturePreparedScene(
  input: PreparedSceneCapture,
): Promise<RasterOutput> {
  input.signal.throwIfAborted();
  switch (input.kind) {
    case 'selection': {
      const { viewport, signal, origin } = input;
      if (
        origin &&
        (!Number.isSafeInteger(origin.deviceLeft) ||
          !Number.isSafeInteger(origin.deviceTop))
      ) {
        throw new Error(
          'Capture origin must contain safe device-pixel integers.',
        );
      }
      const result = await input.channel.exportSelection(input.rootIds, {
        scale: viewport.scale,
        format: 'png',
        contentsOnly: viewport.contentsOnly,
        ...(!viewport.contentsOnly && {
          previewWindow: [
            origin?.deviceLeft ?? 0,
            origin?.deviceTop ?? 0,
            Math.ceil(viewport.width * viewport.scale),
            Math.ceil(viewport.height * viewport.scale),
          ] as const,
        }),
        bounds: { width: viewport.width, height: viewport.height },
        limits: {
          maxBytes: viewport.maxOutputBytes,
          maxPixels: CANDIDATE_RENDER_LIMITS.maxPixels,
          maxMs: input.remainingMs,
        },
        signal,
      });
      signal.throwIfAborted();
      requireExport(result);
      if (!result.geometry)
        throw new Error('Selection export is missing final artifact geometry.');
      // A detached single-root PNG forwards lossy-rendering diagnostics.
      // Live and multi-root captures require an empty outcome report.
      const detachedSingle =
        !viewport.contentsOnly && !origin && input.rootIds.length === 1;
      if (!detachedSingle && result.report.outcomes.length !== 0)
        throw new Error(
          'Selection PNG export reported unsupported element outcomes.',
        );
      const composed = await input.composer.compose({
        roots: [
          {
            rootId: 'selection',
            pngBytes: result.bytes,
            geometry: {
              ...result.geometry,
              deviceLeft:
                result.geometry.deviceLeft - (origin?.deviceLeft ?? 0),
              deviceTop: result.geometry.deviceTop - (origin?.deviceTop ?? 0),
            },
          },
        ],
        viewport,
        signal,
        deviceSize: input.deviceSize,
      });
      signal.throwIfAborted();
      return {
        bytes: composed.pngBytes,
        mimeType: 'image/png',
        width: composed.width,
        height: composed.height,
        diagnostics: detachedSingle
          ? [...reportDiagnostics(result.report), ...composed.diagnostics]
          : composed.diagnostics,
      };
    }
    case 'region': {
      const result = await input.channel.exportRegion({
        ...input.options,
        signal: input.signal,
      });
      input.signal.throwIfAborted();
      requireExport(result);
      return {
        bytes: result.bytes,
        mimeType: input.options.format === 'png' ? 'image/png' : 'image/jpeg',
        width: Math.ceil(input.options.width * input.options.dpr),
        height: Math.ceil(input.options.height * input.options.dpr),
        // What the renderer drew short of the scene (an image over the export's
        // budget, painted as a placeholder) rides with the pixels it affects.
        diagnostics: result.report.outcomes.flatMap((outcome) =>
          outcome.kind === 'vector'
            ? []
            : [
                {
                  kind: 'lossy-rendering' as const,
                  feature: outcome.reason.code,
                  nodeId: outcome.nodeId,
                },
              ],
        ),
      };
    }
  }
}
