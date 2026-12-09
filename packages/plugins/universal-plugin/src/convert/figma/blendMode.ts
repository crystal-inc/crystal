/// <reference types="@figma/plugin-typings" />
import {
  assertNeutralBlendMode,
  type BlendMode as NeutralBlendMode,
} from '../../blendMode';

/**
 * Neutral → Figma blend-mode casing map. Figma stores blend modes UPPERCASE with
 * `_`-separated words (plus `PASS_THROUGH` / `LINEAR_BURN` / `LINEAR_DODGE`, which
 * only Figma has); the neutral 16 lowercase CSS modes are a strict SUBSET, so every
 * neutral mode has a lossless Figma target. Total 1:1 — no degrade. An unrecognised
 * neutral string (outside the 16) throws `Unavailable` (via the shared
 * `assertNeutralBlendMode`), never a silent bad write.
 */
const NEUTRAL_TO_FIGMA: Record<NeutralBlendMode, BlendMode> = {
  normal: 'NORMAL',
  multiply: 'MULTIPLY',
  screen: 'SCREEN',
  overlay: 'OVERLAY',
  darken: 'DARKEN',
  lighten: 'LIGHTEN',
  'color-dodge': 'COLOR_DODGE',
  'color-burn': 'COLOR_BURN',
  'hard-light': 'HARD_LIGHT',
  'soft-light': 'SOFT_LIGHT',
  difference: 'DIFFERENCE',
  exclusion: 'EXCLUSION',
  hue: 'HUE',
  saturation: 'SATURATION',
  color: 'COLOR',
  luminosity: 'LUMINOSITY',
};

export function neutralBlendModeToFigma(v: string): BlendMode {
  // Single-source value check: throws a typed `Unavailable` for anything outside the
  // neutral 16 and narrows `v` to `NeutralBlendMode`, so the map lookup is total.
  assertNeutralBlendMode('figma', v);
  return NEUTRAL_TO_FIGMA[v];
}
