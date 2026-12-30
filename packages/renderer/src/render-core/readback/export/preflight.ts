import {
  exportError,
  withinFormatSides,
  withinPixelBudget,
  type ExportPlan,
  type ExportResult,
} from '@repo/engine/export';
import type {
  ExportNodeIdResolver,
  ExportNodeOptions,
  ExportRegionOptions,
} from './types';
import { EMPTY_REPORT } from './result';

/** Build the plan consumed by the pure node budget predicates. */
export function planFrom(opts: ExportNodeOptions): ExportPlan {
  return {
    // Raw pixels are budgeted like the PNG they would otherwise become.
    format: opts.format === 'rgba' ? 'png' : opts.format,
    scale: opts.scale,
    contentsOnly: opts.contentsOnly ?? true,
    transparentBackground: true,
    limits: opts.limits,
    signal: opts.format === 'pdf' ? undefined : opts.signal,
  };
}

/** Validate node input and pixel limits before either host allocates export work. */
export function precheck(
  nodeId: string,
  opts: ExportNodeOptions,
  idResolver: ExportNodeIdResolver,
):
  | { block: ExportResult }
  | { source: NonNullable<ReturnType<ExportNodeIdResolver>> } {
  if (opts.format !== 'pdf' && opts.signal?.aborted) {
    return { block: exportError({ kind: 'cancelled' }, EMPTY_REPORT) };
  }
  const source = idResolver(nodeId);
  if (source === undefined) {
    return {
      block: exportError(
        { kind: 'failed', detail: 'node id not interned (unknown or retired)' },
        EMPTY_REPORT,
      ),
    };
  }
  if (!Number.isFinite(opts.scale) || !(opts.scale > 0)) {
    return {
      block: exportError(
        { kind: 'failed', detail: `invalid scale (${opts.scale})` },
        EMPTY_REPORT,
      ),
    };
  }
  if (
    opts.format !== 'pdf' &&
    opts.bounds &&
    !withinFormatSides(planFrom(opts), opts.bounds.width, opts.bounds.height)
  ) {
    return {
      block: exportError(
        {
          kind: 'resource-limit',
          limit: 'sides',
          detail: `${opts.format} cannot store a side this long`,
        },
        EMPTY_REPORT,
      ),
    };
  }
  if (
    opts.format !== 'pdf' &&
    opts.bounds &&
    !withinPixelBudget(planFrom(opts), opts.bounds.width, opts.bounds.height)
  ) {
    const devicePixels =
      opts.bounds.width * opts.scale * (opts.bounds.height * opts.scale);
    return {
      block: exportError(
        {
          kind: 'resource-limit',
          limit: 'pixels',
          detail: `${devicePixels} device px exceeds maxPixels ${opts.limits?.maxPixels}`,
        },
        EMPTY_REPORT,
      ),
    };
  }
  return { source };
}

/** Build the plan consumed by the pure region budget predicates. */
export function regionPlan(opts: ExportRegionOptions): ExportPlan {
  return {
    format: opts.format ?? 'jpg',
    scale: opts.dpr,
    contentsOnly: true,
    transparentBackground: opts.format === 'png',
    limits: opts.limits,
    signal: opts.signal,
  };
}

/** Validate region input and pixel limits before either host allocates work. */
export function regionPrecheck(opts: ExportRegionOptions): ExportResult | null {
  if (opts.signal?.aborted)
    return exportError({ kind: 'cancelled' }, EMPTY_REPORT);
  const { viewport } = opts;
  if (
    ![
      viewport.x,
      viewport.y,
      viewport.scale,
      opts.width,
      opts.height,
      opts.dpr,
      opts.background,
    ].every(Number.isFinite) ||
    viewport.scale <= 0 ||
    opts.width <= 0 ||
    opts.height <= 0 ||
    opts.dpr <= 0 ||
    opts.background < 0 ||
    opts.background > 0xffffff
  ) {
    return exportError(
      { kind: 'failed', detail: 'invalid export region' },
      EMPTY_REPORT,
    );
  }
  const f32Dpr = Math.fround(opts.dpr);
  const deviceValues = [
    viewport.scale,
    viewport.x,
    viewport.y,
    opts.width,
    opts.height,
  ].map((value) => Math.fround(Math.fround(value) * f32Dpr));
  if (!deviceValues.every(Number.isFinite)) {
    return exportError(
      { kind: 'failed', detail: 'invalid export region' },
      EMPTY_REPORT,
    );
  }
  if (!withinPixelBudget(regionPlan(opts), opts.width, opts.height)) {
    return exportError(
      {
        kind: 'resource-limit',
        limit: 'pixels',
        detail: 'region exceeds maxPixels',
      },
      EMPTY_REPORT,
    );
  }
  return null;
}
