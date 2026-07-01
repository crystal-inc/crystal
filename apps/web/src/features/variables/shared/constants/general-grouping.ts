import { GENERAL_TYPE_OPTIONS, type VariableType } from '@repo/engine/variables';

/**
 * GENERAL-category grouping for the SIMPLE variables panel only. The advanced
 * manager keeps grouping per concrete `VariableType`; the panel collapses those
 * into the broad buckets a designer picks on create — Color / Number / Boolean /
 * Combination / Option / Asset / String — so the list reads simpler. Storage is
 * UNCHANGED: every variable keeps its concrete type; this is display grouping.
 *
 * Derived from the create funnel's `GENERAL_TYPE_OPTIONS` (the same vocabulary
 * the type picker shows), so the panel's groups always match it.
 */

/** General keys in display order. */
export const GENERAL_GROUP_ORDER: readonly string[] = GENERAL_TYPE_OPTIONS.map((o) => o.general);

/** General key → display label. */
export const GENERAL_GROUP_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  GENERAL_TYPE_OPTIONS.map((o) => [o.general, o.label]),
);

/** Concrete stored type → its general bucket key. Types not covered here (e.g.
 *  the rare `dimension` / `other`) fall back to grouping under themselves. */
export const GENERAL_GROUP_OF_TYPE: Readonly<Record<string, string>> = (() => {
  const m: Record<string, string> = {};
  for (const o of GENERAL_TYPE_OPTIONS) {
    if (o.defaultType) m[o.defaultType] = o.general;
    for (const c of o.children) m[c.type] = o.general;
  }
  return m;
})();

/** Representative concrete type to seed the create modal from a general group's
 *  `+` — the umbrella/leaf `defaultType`, or a grouping's first child. */
export const GENERAL_CREATE_TYPE: Readonly<Record<string, VariableType>> = (() => {
  const m: Record<string, VariableType> = {};
  for (const o of GENERAL_TYPE_OPTIONS) {
    const rep = o.defaultType ?? o.children[0]?.type;
    if (rep) m[o.general] = rep;
  }
  return m;
})();
