export type {
  RGBA,
  HSVA,
  HSLA,
  ColorStop,
  SolidPaint,
  LinearGradientPaint,
  RadialGradientPaint,
  AngularGradientPaint,
  DiamondGradientPaint,
  GradientPaint,
  Paint,
  ColorStyle,
} from './types';

export { BLACK, WHITE } from './types';

export {
  rgbaToHex, rgbaToHex8, hexToRgba,
  rgbaToHsva, hsvaToRgba,
  rgbaToHsla, hslaToRgba,
  rgbaToPixi, rgbaToCss,
} from './conversions';

export { interpolateColor, sampleGradient } from './gradient';

export { migrateFill, migrateStroke, isFillLegacy, isStrokeLegacy, migrateEffect, isEffectLegacy } from './migration';
