/**
 * Per-image tone adjustments — seven scalar controls, each in the range
 * `[-1, 1]` with `0` = neutral (no change). Mirrors the mainstream tool's `ImageFilters`
 * model exactly (identical field names + ranges), so an image imported from a
 * `.fig` round-trips losslessly and a plugin descriptor can be honest about the
 * shape it speaks.
 *
 * Semantics:
 *   * `exposure`    — global gain (brighten / darken).
 *   * `contrast`    — expand / compress around mid-grey.
 *   * `saturation`  — push toward / away from luma (grayscale at `-1`).
 *   * `temperature` — warm (`+`, red up / blue down) ↔ cool (`-`).
 *   * `tint`        — green (`-`) ↔ magenta (`+`).
 *   * `highlights`  — lift / lower the BRIGHT tonal range only.
 *   * `shadows`     — lift / lower the DARK tonal range only.
 *
 * `highlights` / `shadows` are tonal-range dependent (they act on part of the
 * luminance curve), so unlike the other five they are NOT expressible as a
 * single linear colour matrix — the renderer applies the full set through a
 * per-pixel SkSL colour filter.
 */
export interface ImageAdjustments {
  exposure: number;
  contrast: number;
  saturation: number;
  temperature: number;
  tint: number;
  highlights: number;
  shadows: number;
}

/**
 * The seven adjustment fields in WIRE ORDER. Single source of truth for
 * serialization: the delta writer packs `[f32; 7]` in this order, the Rust
 * reader unpacks in this order, and the SkSL colour filter declares its
 * uniforms in this order. Never reorder without changing all three sides.
 */
export const IMAGE_ADJUSTMENT_ORDER = [
  'exposure',
  'contrast',
  'saturation',
  'temperature',
  'tint',
  'highlights',
  'shadows',
] as const satisfies readonly (keyof ImageAdjustments)[];

/** All-neutral adjustments (every field `0`) — the no-op default. */
export const NEUTRAL_IMAGE_ADJUSTMENTS: ImageAdjustments = {
  exposure: 0,
  contrast: 0,
  saturation: 0,
  temperature: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
};

/**
 * True when every adjustment field is `0` — i.e. the image needs no tone
 * filter at all. `undefined` (absent adjustments) is neutral by definition.
 * The delta writer uses this to omit the adjustment block for a plain image,
 * and the renderer uses it to skip the colour filter entirely (so a neutral
 * adjustment is byte-identical to no adjustment).
 */
export function imageAdjustmentsAreNeutral(
  a: ImageAdjustments | undefined | null,
): boolean {
  if (!a) return true;
  return IMAGE_ADJUSTMENT_ORDER.every((k) => a[k] === 0);
}

/**
 * Clamp every field into the valid `[-1, 1]` range, returning a fresh object.
 * Importers and UI edits route through this so an out-of-range value can never
 * reach the wire (the renderer's SkSL treats the inputs as pre-clamped).
 */
export function clampImageAdjustments(a: ImageAdjustments): ImageAdjustments {
  const clamp = (v: number) => (v < -1 ? -1 : v > 1 ? 1 : v);
  return {
    exposure: clamp(a.exposure),
    contrast: clamp(a.contrast),
    saturation: clamp(a.saturation),
    temperature: clamp(a.temperature),
    tint: clamp(a.tint),
    highlights: clamp(a.highlights),
    shadows: clamp(a.shadows),
  };
}
