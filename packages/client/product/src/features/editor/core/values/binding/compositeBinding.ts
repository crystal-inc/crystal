import type { ValueSource } from '@repo/engine/nodes';
import {
  asPureReference,
  bindingTargetKey,
  compositePropertySourceTargetForBinding,
  parseBindingTargetKey,
  type BindingTarget,
  type CompositePropertySourceTarget,
} from '@repo/engine/tokens';

export type CompositeProperty = CompositePropertySourceTarget['property'];
type TextBindingField = Extract<BindingTarget, { kind: 'text' }>['field'];

/** The text fields a Typography Token can drive, in panel order. */
export const TYPOGRAPHY_TEXT_FIELDS = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'paragraphSpacing',
  'paragraphIndent',
  'textCase',
  'textDecoration',
] as const satisfies readonly TextBindingField[];
export type TypographyTextField = (typeof TYPOGRAPHY_TEXT_FIELDS)[number];

function parseKey(key: string): BindingTarget | null {
  try {
    return parseBindingTargetKey(key);
  } catch {
    return null;
  }
}

/**
 * The Token driving a composite Property on one node, read from its part
 * entries: a composite source writes one entry per part, each carrying the
 * style's `{path}` and a `subField`.
 */
export function compositeBindingPath(
  sources: Readonly<Record<string, ValueSource>>,
  property: CompositeProperty,
  effectKey?: string,
): string | null {
  for (const [key, entry] of Object.entries(sources)) {
    if (entry.subField === undefined) continue;
    const target = parseKey(key);
    if (target === null) continue;
    if (
      effectKey !== undefined &&
      (target.kind !== 'effect' || target.effectKey !== effectKey)
    )
      continue;
    if (compositePropertySourceTargetForBinding(target)?.property !== property)
      continue;
    const path = asPureReference(entry.source);
    if (path !== null) return path;
  }
  return null;
}

/**
 * The text fields that no longer follow the bound Typography Token: a part the
 * Token defines whose entry was removed by an edit or replaced by an atomic
 * binding. A part the Token does not define is never an override.
 */
export function typographyOverrides(
  sources: Readonly<Record<string, ValueSource>>,
  definedParts: ReadonlySet<string>,
): ReadonlySet<TypographyTextField> {
  const overridden = new Set<TypographyTextField>();
  for (const field of TYPOGRAPHY_TEXT_FIELDS) {
    if (!definedParts.has(field)) continue;
    const entry = sources[bindingTargetKey({ kind: 'text', field })];
    if (entry?.subField === undefined) overridden.add(field);
  }
  return overridden;
}
