import type { Shadow, Blur, Color } from '@penpot/plugin-types';
import type { Effect as NeutralEffect } from '../../ir/read';
import type { Hex } from '../../paint';
import { Unavailable } from '../../errors';
import { neutralHexToPenpot, penpotColorToNeutralHex } from './color';

/**
 * ONE penpot effect, reified as a discriminated union.
 *
 * Penpot has NO single effect type — a node carries `shadows: Shadow[]` PLUS an
 * optional `blur: Blur` (two disjoint surfaces), so a single neutral {@link NeutralEffect}
 * maps to exactly one of them (same reasoning Figma's stroke reification uses: no host
 * single type, so reify). The `kind` tag lets the converter narrow without a cast.
 */
export type PenpotEffect =
  | { readonly kind: 'shadow'; readonly shadow: Shadow }
  | { readonly kind: 'blur'; readonly blur: Blur };

/** neutral shadow hex → penpot `Color` (6-digit hex + separate `opacity`). */
function hexToPenpotColor(hex: Hex): Color {
  const { fillColor, fillOpacity } = neutralHexToPenpot(hex);
  return { color: fillColor, opacity: fillOpacity };
}

/**
 * penpot shadow `Color` → neutral hex. `undefined` (no color) → omit. A gradient
 * shadow color has no neutral shape → typed {@link Unavailable} (never-silent).
 */
function readShadowColor(c: Color | undefined): Hex | undefined {
  if (c === undefined) return undefined;
  if (c.gradient !== undefined) {
    throw new Unavailable(
      'effect',
      'penpot',
      'neutral shadow color is a solid hex; cannot read a gradient shadow color',
    );
  }
  if (c.color === undefined) return undefined;
  return penpotColorToNeutralHex(c.color, c.opacity ?? 1);
}

/**
 * Neutral {@link NeutralEffect} → a {@link PenpotEffect}. `dropShadow`/`innerShadow`
 * map to a penpot `Shadow` (`style: drop-shadow`/`inner-shadow`), `blur` to a
 * `Blur` (a layer blur). Penpot stores visibility as `hidden` (inverse of the
 * neutral `visible`, matching the adapter's scalar polarity). `offset` defaults to
 * `0,0`; `color` / `spread` ride only when present.
 *
 * Loud degrade: penpot has NO `backgroundBlur` (its only blur is `layer-blur`), so
 * a neutral `backgroundBlur` cannot be emitted → typed {@link Unavailable}.
 */
export function convertEffectToPenpot(e: NeutralEffect): PenpotEffect {
  switch (e.type) {
    case 'dropShadow':
    case 'innerShadow': {
      const shadow: Shadow = {
        style: e.type === 'dropShadow' ? 'drop-shadow' : 'inner-shadow',
        offsetX: e.offset?.x ?? 0,
        offsetY: e.offset?.y ?? 0,
        blur: e.radius,
        hidden: !e.visible,
      };
      if (e.spread !== undefined) shadow.spread = e.spread;
      if (e.color !== undefined) shadow.color = hexToPenpotColor(e.color);
      return { kind: 'shadow', shadow };
    }
    case 'blur':
      return { kind: 'blur', blur: { value: e.radius, hidden: !e.visible } };
    case 'backgroundBlur':
      throw new Unavailable(
        'effect',
        'penpot',
        'penpot has no background-blur effect (its only blur is layer-blur)',
      );
    default: {
      const _never: never = e.type;
      throw new Unavailable(
        'effect',
        'penpot',
        `unsupported neutral effect type: ${JSON.stringify(_never)}`,
      );
    }
  }
}

/**
 * Inverse of {@link convertEffectToPenpot}: a {@link PenpotEffect} back to neutral.
 * `hidden` inverts to `visible`; the penpot `Color` folds to a `#rrggbb(aa)` hex;
 * `offsetX`/`offsetY` → `offset`; `spread` carries through. A `layer-blur` reads back
 * as the neutral `blur` (penpot never emits a `backgroundBlur`, so that neutral kind
 * is an outbound-only impossibility — the documented asymmetry).
 *
 * Loud degrades (never-silent): a penpot shadow with NO `style` (no definite neutral
 * effect type to fabricate), and a gradient shadow color (via {@link readShadowColor}).
 */
export function convertEffectToNeutral(pe: PenpotEffect): NeutralEffect {
  switch (pe.kind) {
    case 'shadow': {
      const s = pe.shadow;
      if (s.style === undefined) {
        throw new Unavailable(
          'effect',
          'penpot',
          'penpot shadow has no style; cannot pick a neutral effect type',
        );
      }
      const out: NeutralEffect = {
        type: s.style === 'drop-shadow' ? 'dropShadow' : 'innerShadow',
        visible: !(s.hidden ?? false),
        radius: s.blur ?? 0,
        offset: { x: s.offsetX ?? 0, y: s.offsetY ?? 0 },
      };
      const color = readShadowColor(s.color);
      if (color !== undefined) out.color = color;
      if (s.spread !== undefined) out.spread = s.spread;
      return out;
    }
    case 'blur':
      return {
        type: 'blur',
        visible: !(pe.blur.hidden ?? false),
        radius: pe.blur.value ?? 0,
      };
    default: {
      const _never: never = pe;
      throw new Unavailable(
        'effect',
        'penpot',
        `unknown penpot effect: ${JSON.stringify(_never)}`,
      );
    }
  }
}
