/**
 * The source-INDEPENDENT export plan: the plain data contract an exporter reads
 * BEFORE it lowers a scene to a specific format. It declares the target, the device
 * scale, framing, background transparency, the resource ceilings, and an optional
 * `AbortSignal`.
 *
 * The frozen Phase-5 decision is that resource limits are checked BEFORE any
 * allocation, so the plan is where they're DECLARED. The checking itself is wired by
 * the exporters (Task 5.2); this module only carries the shape plus the pure
 * predicates a checker composes.
 */

/** The output targets a plan can request. `png`/`jpg` are the raster pair. */
export type ExportTargetFormat = 'svg' | 'png' | 'jpg' | 'pdf';

/**
 * The declared resource ceilings for one export. All optional: an absent field is
 * "unbounded on that axis". Checked before allocation so an over-budget export fails
 * with a typed `resource-limit` error instead of OOM-ing.
 */
export interface ExportResourceLimits {
  /** Max encoded output size, in bytes. */
  readonly maxBytes?: number;
  /** Max allocated surface size, in DEVICE pixels (bounds × scale, both axes). */
  readonly maxPixels?: number;
  /** Max wall-clock time for the export, in milliseconds. */
  readonly maxMs?: number;
}

/** The pre-lowering plan every exporter consumes. Plain data: no logic. */
export interface ExportPlan {
  readonly format: ExportTargetFormat;
  /** Device scale: `1`, `2`, `0.5`, … The offscreen surface is `bounds × scale`. */
  readonly scale: number;
  /** `true` frames to the root node's box; `false` to the visual union of the subtree. */
  readonly contentsOnly: boolean;
  /** `true` leaves the background transparent; `false` composites the canvas background. */
  readonly transparentBackground: boolean;
  /** Declared ceilings; absent → unbounded. */
  readonly limits?: ExportResourceLimits;
  /** Cooperative cancellation seam; absent → not cancellable. */
  readonly signal?: AbortSignal;
}

/**
 * Pure predicate: would rendering `width × height` (world/CSS units) at the plan's
 * scale stay within the declared pixel ceiling? `true` when no ceiling is declared.
 * The device area is `(width · scale) · (height · scale)`.
 */
export function withinPixelBudget(
  plan: ExportPlan,
  width: number,
  height: number,
): boolean {
  const max = plan.limits?.maxPixels;
  if (max === undefined) return true;
  const devicePixels = width * plan.scale * (height * plan.scale);
  return devicePixels <= max;
}

/** A JPG stores each side in 16 bits. */
const MAX_JPG_SIDE = 65_535;

/** Pure predicate: can the plan's format hold a picture of this size at its scale? */
export function withinFormatSides(
  plan: ExportPlan,
  width: number,
  height: number,
): boolean {
  const longest = Math.ceil(Math.max(width, height) * plan.scale);
  return plan.format !== 'jpg' || longest <= MAX_JPG_SIDE;
}

/**
 * Pure predicate: does an encoded output of `bytes` stay within the declared byte
 * ceiling? `true` when no ceiling is declared.
 */
export function withinByteBudget(plan: ExportPlan, bytes: number): boolean {
  const max = plan.limits?.maxBytes;
  if (max === undefined) return true;
  return bytes <= max;
}
