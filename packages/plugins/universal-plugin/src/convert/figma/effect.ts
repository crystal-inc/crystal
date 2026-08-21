/// <reference types="@figma/plugin-typings" />
import type { Effect as NeutralEffect } from '../../ir/read';
import type { Hex } from '../../paint';
import { Unavailable } from '../../errors';
import { FIGMA_BLEND_MODES } from '../../vocabulary/figma';
import { hexToFigmaRGB, figmaRGBToHex } from './color';

/**
 * figma requires `blendMode` on every shadow effect; the neutral {@link NeutralEffect}
 * has no blend vocabulary, so an emitted shadow always uses figma's `NORMAL` default
 * (and the READ path rejects any OTHER blend — see {@link convertEffectToNeutral}).
 *
 * The spelling comes from the shared figma vocabulary, not from a literal here: an
 * effect's blend mode is the SAME vocabulary a node's blend mode uses, so writing
 * it out again would be the second copy this repository just finished removing.
 */
const NORMAL_BLEND: BlendMode = FIGMA_BLEND_MODES.normal.figma;

/** neutral shadow hex → figma `RGBA` (r/g/b/a all 0..1) — the shadow color incl. its alpha. */
function hexToFigmaRGBA(hex: Hex): RGBA {
  const { color, opacity } = hexToFigmaRGB(hex);
  return { r: color.r, g: color.g, b: color.b, a: opacity };
}

/**
 * Neutral {@link NeutralEffect} → a figma `Effect`. The four neutral kinds map 1:1 to
 * figma's four (`dropShadow→DROP_SHADOW`, `innerShadow→INNER_SHADOW`,
 * `blur→LAYER_BLUR`, `backgroundBlur→BACKGROUND_BLUR`). Shadows carry `color` / `offset`
 * / `spread` (figma requires `color` + `offset`, so a color-less neutral shadow defaults
 * to opaque black + zero offset); blurs carry only `radius` (as a `NORMAL` blur).
 */
export function convertEffectToFigma(e: NeutralEffect): Effect {
  switch (e.type) {
    case 'dropShadow':
      return {
        type: 'DROP_SHADOW',
        color: e.color !== undefined ? hexToFigmaRGBA(e.color) : { r: 0, g: 0, b: 0, a: 1 },
        offset: e.offset ?? { x: 0, y: 0 },
        radius: e.radius,
        visible: e.visible,
        blendMode: NORMAL_BLEND,
        ...(e.spread !== undefined ? { spread: e.spread } : {}),
      };
    case 'innerShadow':
      return {
        type: 'INNER_SHADOW',
        color: e.color !== undefined ? hexToFigmaRGBA(e.color) : { r: 0, g: 0, b: 0, a: 1 },
        offset: e.offset ?? { x: 0, y: 0 },
        radius: e.radius,
        visible: e.visible,
        blendMode: NORMAL_BLEND,
        ...(e.spread !== undefined ? { spread: e.spread } : {}),
      };
    case 'blur':
      return { type: 'LAYER_BLUR', blurType: 'NORMAL', radius: e.radius, visible: e.visible };
    case 'backgroundBlur':
      return { type: 'BACKGROUND_BLUR', blurType: 'NORMAL', radius: e.radius, visible: e.visible };
    default: {
      const _never: never = e.type;
      throw new Unavailable('node.dropShadow', 'figma', `unsupported neutral effect type: ${JSON.stringify(_never)}`);
    }
  }
}

/**
 * Inverse of {@link convertEffectToFigma}: a figma `Effect` back to neutral. `color`
 * folds to a `#rrggbb(aa)` hex; `offset` / `spread` carry through on shadows; blurs
 * read only `radius`.
 *
 * Loud degrades (never-silent — the neutral model can't hold this structure):
 * - a shadow with a NON-`NORMAL` `blendMode` (the neutral effect carries no blend);
 * - a `PROGRESSIVE` blur (start/end radius + offsets the neutral model lacks);
 * - any figma effect kind outside the four (`NOISE` / `TEXTURE` / `GLASS` / `SHADER`).
 */
export function convertEffectToNeutral(e: Effect): NeutralEffect {
  switch (e.type) {
    case 'DROP_SHADOW':
    case 'INNER_SHADOW': {
      if (e.blendMode !== NORMAL_BLEND) {
        throw new Unavailable(
          'node.dropShadow',
          'figma',
          `neutral effect cannot carry a "${e.blendMode}" shadow blendMode (NORMAL only)`,
        );
      }
      const out: NeutralEffect = {
        type: e.type === 'DROP_SHADOW' ? 'dropShadow' : 'innerShadow',
        visible: e.visible,
        radius: e.radius,
        color: figmaRGBToHex({ r: e.color.r, g: e.color.g, b: e.color.b }, e.color.a),
        offset: { x: e.offset.x, y: e.offset.y },
      };
      if (e.spread !== undefined) out.spread = e.spread;
      return out;
    }
    case 'LAYER_BLUR':
    case 'BACKGROUND_BLUR': {
      if (e.blurType !== 'NORMAL') {
        throw new Unavailable(
          'node.dropShadow',
          'figma',
          `neutral effect cannot represent a ${e.blurType} blur (NORMAL only)`,
        );
      }
      return {
        type: e.type === 'LAYER_BLUR' ? 'blur' : 'backgroundBlur',
        visible: e.visible,
        radius: e.radius,
      };
    }
    default:
      throw new Unavailable('node.dropShadow', 'figma', `neutral effect cannot represent a figma "${e.type}" effect`);
  }
}
