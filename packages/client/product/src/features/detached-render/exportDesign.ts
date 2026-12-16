import { degradation, omittedOutcome } from '@repo/engine/export';
import { parse } from '@repo/crystal-format';
import {
  materializeRasterScene,
  prepareRasterSceneScope,
} from '@repo/design-render/rasterScene';
import { CANDIDATE_RENDER_LIMITS } from '@repo/renderer';
import {
  abortableWriteSlices,
  MAIN_THREAD_WRITE_SLICES,
} from '@/shared/mainThreadWriteSlices';
import type { DesignExportJob, DesignExportResult } from './detachedRenderJob';
import type { DetachedRenderRealm } from './detachedRenderRealm';
import {
  describeRasterFailure,
  isTimeoutFailure,
  namesLimit,
} from './rasterFailure';
import { DETACHED_RENDER_MAX_NODES } from './detachedRenderLimits';
import {
  prepareDesignScene,
  type DesignSceneWork,
} from './scene/prepareDesignScene';

const failure = (
  reason: Extract<DesignExportResult, { ok: false }>['reason'],
  detail: string,
): DesignExportResult => ({
  op: 'export',
  ok: false,
  reason,
  detail: detail.slice(0, 2000),
});

const NO_WORK: DesignSceneWork = { start() {}, end() {} };

/**
 * One root of a design as a file, drawn the way a look draws it (the same scene, fonts,
 * images, programs and canonical layout, in a render-core of the realm's own) and exported
 * in Crystal's export format at the requested scale. Never touches an open canvas.
 */
export async function exportDesign(
  job: DesignExportJob,
  realm: DetachedRenderRealm,
): Promise<DesignExportResult> {
  const { signal } = realm;
  signal?.throwIfAborted();
  const parsed = parse(job.crystal, { mode: 'lenient' });
  const built = await materializeRasterScene(
    prepareRasterSceneScope(parsed.doc, { rootIds: [job.rootId] }),
    DETACHED_RENDER_MAX_NODES,
    signal ? abortableWriteSlices(signal) : MAIN_THREAD_WRITE_SLICES,
  );
  if (!built.ok) return failure(built.reason, built.detail);
  const { scene } = built;
  try {
    const prepared = await prepareDesignScene(
      { ...scene, programs: scene.workspace.programs },
      {
        loadFonts: realm.loadFonts,
        images: realm.images,
        ...(realm.createRasterByteSource
          ? { createRasterByteSource: realm.createRasterByteSource }
          : {}),
        ...(signal ? { signal } : {}),
        work: NO_WORK,
        trace: () => {},
      },
    );
    if (!prepared.ok) return failure(prepared.reason, prepared.detail);
    let materialized: Awaited<ReturnType<typeof prepared.materialize>>;
    try {
      materialized = await prepared.materialize();
    } catch (error) {
      signal?.throwIfAborted();
      const detail = error instanceof Error ? error.message : String(error);
      return failure(
        namesLimit(detail) ? 'too-large' : 'render-failed',
        detail,
      );
    }
    const request = {
      materialization: materialized.materialization,
      selection: { rootIds: [...prepared.selectedRoots] },
      layoutContext: 'snapshot' as const,
      viewport: {
        scale: job.scale,
        width: 1,
        height: 1,
        contentsOnly: job.contentsOnly,
        background: { kind: 'transparent' as const },
        maxOutputBytes: CANDIDATE_RENDER_LIMITS.maxOutputBytes,
      },
      ...(signal ? { signal } : {}),
    };
    const output = {
      format: job.format,
      ...(job.quality !== undefined ? { quality: job.quality } : {}),
    };
    const exported = materialized.binarySource
      ? await realm.rasterizer.exportFile(
          request,
          output,
          materialized.binarySource,
        )
      : await realm.rasterizer.exportFile(request, output);
    if (!exported.ok)
      return failure(
        signal?.aborted || exported.failures.some(isTimeoutFailure)
          ? 'timeout'
          : 'render-failed',
        exported.failures.map(describeRasterFailure).join('; ') ||
          'export failed',
      );
    return {
      op: 'export',
      ok: true,
      format: exported.file.format,
      bytes: exported.file.bytes,
      report: {
        outcomes: [
          // Named in the report, so a caller can find the element it lost.
          ...prepared.notRendered.map(({ id, reason }) =>
            omittedOutcome(id, degradation('unsupported-node', reason)),
          ),
          ...exported.file.report.outcomes,
        ],
      },
    };
  } finally {
    await scene.dispose();
  }
}
