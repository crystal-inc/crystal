import { Unavailable } from './errors';
import type { HostId } from './host';

/**
 * The neutral blend-mode vocabulary — the 16 CSS blend modes, lowercase.
 *
 * This runtime tuple is the SINGLE source of truth for "which blend modes the SDK
 * models": the {@link BlendMode} TYPE is derived from it (so the type union and the
 * runtime set can never drift), and every host's write path PLUS the atomic
 * pre-flight validate a candidate value against it. Penpot + crystal store this
 * casing 1:1; Figma's UPPERCASE set is a strict superset that maps down (see
 * `convert/figma/blendMode`). A value outside these 16 (e.g. Figma's `PLUS_LIGHTER`)
 * has no faithful neutral target, so it degrades to a typed {@link Unavailable} on
 * every host — never a silent write.
 *
 * Like `paint.ts` / `stroke.ts` / `constraints.ts` / `layoutGrid.ts`, this is a
 * NEUTRAL vocabulary module — deliberately NO `@repo/*` import; it mirrors
 * `@repo/paint`'s `BlendMode` by STRUCTURE only.
 */
export const NEUTRAL_BLEND_MODES = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
] as const;

/** The 16 CSS blend modes, lowercase — derived from {@link NEUTRAL_BLEND_MODES} so type + set can't drift. */
export type BlendMode = (typeof NEUTRAL_BLEND_MODES)[number];

const NEUTRAL_BLEND_MODE_SET: ReadonlySet<string> = new Set(
  NEUTRAL_BLEND_MODES,
);

/** The one membership check — `true` iff `value` is one of the neutral 16 blend modes. */
export function isNeutralBlendMode(value: unknown): value is BlendMode {
  return typeof value === 'string' && NEUTRAL_BLEND_MODE_SET.has(value);
}

/**
 * Assert `value` is one of the neutral 16 blend modes, else throw a typed
 * {@link Unavailable} stamped with `host`. The single throw helper shared by every
 * host's blendMode write path AND the atomic pre-flight, so an out-of-16 value is
 * NEVER written silently — it degrades identically on figma / penpot / crystal.
 */
export function assertNeutralBlendMode(
  host: HostId,
  value: unknown,
): asserts value is BlendMode {
  if (!isNeutralBlendMode(value)) {
    throw new Unavailable(
      'node.blendMode',
      host,
      `unknown blend mode: ${JSON.stringify(value)}`,
    );
  }
}
