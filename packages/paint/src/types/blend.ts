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
  // native Skia `Plus` blend. Its darkening twin (linear-burn) needs a custom
  // SkSL blender and is deliberately NOT included (roadmap P6).
  | 'linear-dodge';
