export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity'
  // Additive compositing ("Plus lighter" / the mainstream tool's LINEAR_DODGE) — maps to the
  // native Skia `Plus` blend.
  | 'linear-dodge'
  // Subtractive compositing (LINEAR_BURN) — the darkening twin of linear-dodge.
  // Skia has no native `SkBlendMode` for it, so render-core applies it via a
  // custom SkSL blender (`linear_burn_blender`), proven pixel-exact against the
  // separable-composite reference. First class end-to-end, same as linear-dodge.
  | 'linear-burn';

/**
 * Every `BlendMode`, keyed by the union itself so the runtime list cannot drift
 * from the type in either direction — a mode added to `BlendMode` without an
 * entry here is a compile error, and an entry with no matching member likewise.
 * The sibling of `IMAGE_ADJUSTMENT_ORDER`: the paint model owns the runtime
 * projection of its own unions, so consumers that must enumerate them (the
 * scene-snapshot codec's closed enumeration, pickers, host converters) share
 * ONE source instead of re-listing the members.
 *
 * Order is insertion order and carries no meaning — unlike
 * `IMAGE_ADJUSTMENT_ORDER`, nothing packs blend modes positionally.
 */
const BLEND_MODE_MEMBERS: Record<BlendMode, true> = {
  normal: true,
  multiply: true,
  screen: true,
  overlay: true,
  darken: true,
  lighten: true,
  'color-dodge': true,
  'color-burn': true,
  'hard-light': true,
  'soft-light': true,
  difference: true,
  exclusion: true,
  hue: true,
  saturation: true,
  color: true,
  luminosity: true,
  'linear-dodge': true,
  'linear-burn': true,
};

export const BLEND_MODES = Object.keys(
  BLEND_MODE_MEMBERS,
) as readonly BlendMode[];
