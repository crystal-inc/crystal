/// <reference types="@figma/plugin-typings" />
import type { BlendMode as NeutralBlendMode } from '../../ir/read';
import { Unavailable } from '../../errors';

/**
 * Neutral → Figma blend-mode casing map. Figma stores blend modes UPPERCASE with
 * `_`-separated words (plus `PASS_THROUGH` / `LINEAR_BURN` / `LINEAR_DODGE`, which
 * only Figma has); the neutral 16 lowercase CSS modes are a strict SUBSET, so every
 * neutral mode has a lossless Figma target. Total 1:1 — no degrade. An unrecognised
 * neutral string (outside the 16) throws `Unavailable`, never a silent bad write.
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
  const out = NEUTRAL_TO_FIGMA[v as NeutralBlendMode];
  if (out === undefined) {
    throw new Unavailable('node.blendMode', 'figma', `unknown blend mode: ${JSON.stringify(v)}`);
  }
  return out;
}
