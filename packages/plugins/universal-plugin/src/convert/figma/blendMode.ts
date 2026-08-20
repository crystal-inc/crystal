/// <reference types="@figma/plugin-typings" />
import { assertNeutralBlendMode, type BlendMode as NeutralBlendMode } from '../../blendMode';
import { Unavailable } from '../../errors';
import { FIGMA_BLEND_MODES, readFigmaBlendMode } from '../../vocabulary/figma';

/**
 * The figma blend-mode ADAPTER. The decision — which figma spelling means which
 * blend mode — lives in `vocabulary/figma`, shared with Crystal's `.fig` importer
 * so the two cannot answer the same question differently. All this file does is
 * apply the neutral vocabulary's own boundary to it and throw in this SDK's way.
 *
 * Figma's set is a strict SUPERSET of the neutral 16 CSS modes: it spells them
 * UPPERCASE with `_`-separated words, and adds `PASS_THROUGH`, `LINEAR_DODGE` and
 * `LINEAR_BURN`. So every neutral mode has a lossless figma target, and the write
 * direction is total 1:1 with no degrade.
 */

export function neutralBlendModeToFigma(v: string): BlendMode {
  // Single-source value check: throws a typed `Unavailable` for anything outside the
  // neutral 16 and narrows `v` to `NeutralBlendMode`, so the table lookup is total.
  assertNeutralBlendMode('figma', v);
  return FIGMA_BLEND_MODES[v].figma;
}

/**
 * The READ direction, DERIVED from the same table so the two cannot drift.
 *
 * `PASS_THROUGH` reads as `normal`, matching the `.fig` importer — see the note on
 * that row for why, and for what a round trip loses. The two modes only Crystal's
 * engine carries (`LINEAR_DODGE` / `LINEAR_BURN`) have no neutral reading and throw
 * a typed `Unavailable`: outside the neutral 16, a read is exact-or-throw, never a
 * silent approximation.
 */
export function figmaBlendModeToNeutral(v: string): NeutralBlendMode {
  const reading = readFigmaBlendMode(v);
  if (reading === undefined) {
    throw new Unavailable('node.blendMode', 'figma', `figma blend mode "${v}" has no neutral reading`);
  }
  if (!FIGMA_BLEND_MODES[reading].neutral) {
    throw new Unavailable(
      'node.blendMode',
      'figma',
      `figma blend mode "${v}" reads as "${reading}", which is outside the neutral blend vocabulary`,
    );
  }
  return reading as NeutralBlendMode;
}
