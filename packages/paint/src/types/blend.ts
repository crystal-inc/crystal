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
