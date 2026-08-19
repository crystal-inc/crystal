/// <reference types="@figma/plugin-typings" />
import { assertNeutralBlendMode, type BlendMode as NeutralBlendMode } from '../../blendMode';
import { Unavailable } from '../../errors';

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

/**
 * The READ direction, INVERTED from the same map so the two cannot drift.
 *
 * Figma's set is a strict superset, so the three modes only Figma has
 * (`PASS_THROUGH`, `LINEAR_BURN`, `LINEAR_DODGE`) have no neutral reading and
 * throw a typed `Unavailable` — a read is exact-or-throw, never a degrade.
 */
const FIGMA_TO_NEUTRAL: ReadonlyMap<string, NeutralBlendMode> = new Map(
  Object.entries(NEUTRAL_TO_FIGMA).map(([neutral, figmaMode]) => [figmaMode, neutral as NeutralBlendMode]),
);

export function figmaBlendModeToNeutral(v: string): NeutralBlendMode {
  const neutral = FIGMA_TO_NEUTRAL.get(v);
  if (neutral === undefined) {
    throw new Unavailable('node.blendMode', 'figma', `figma blend mode "${v}" has no neutral reading`);
  }
  return neutral;
}
