import { asPureReference } from '@repo/engine/tokens';
import { sameCanonical } from '../model/canonical';
import { createDefaultStroke, hexToRgba, solidFill } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import type { CrystalAttrs, CrystalAttrValue } from '../model/types';

/** Scalar Text references drive the existing whole-Text source targets. */
export const INLINE_TEXT_FIELDS = {
  size: 'fontSize',
  family: 'fontFamily',
  weight: 'fontWeight',
  lineHeight: 'lineHeight',
  letterSpacing: 'letterSpacing',
  case: 'textCase',
  decoration: 'textDecoration',
} as const;

const SCALARS: Readonly<
  Record<string, { key: string; fallback: CrystalAttrValue }>
> = {
  x: { key: 'transform:x', fallback: 0 },
  y: { key: 'transform:y', fallback: 0 },
  w: { key: 'transform:width', fallback: 100 },
  h: { key: 'transform:height', fallback: 100 },
  rotation: { key: 'transform:rotation', fallback: 0 },
  minW: { key: 'transform:minWidth', fallback: 0 },
  maxW: { key: 'transform:maxWidth', fallback: 0 },
  minH: { key: 'transform:minHeight', fallback: 0 },
  maxH: { key: 'transform:maxHeight', fallback: 0 },
  opacity: { key: 'appearance:opacity', fallback: 1 },
  visible: { key: 'appearance-visibility', fallback: true },
  gap: { key: 'layout:gap', fallback: 0 },
  wrapGap: { key: 'layout:counterAxisSpacing', fallback: 0 },
  radius: { key: 'cornerRadius:all', fallback: 0 },
};
const PADDING_KEYS = ['Top', 'Right', 'Bottom', 'Left'].map(
  (side) => `layout:padding${side}`,
);

export interface InlineReferenceError {
  readonly attr: string;
  readonly message: string;
}

function object(
  value: CrystalAttrValue | undefined,
): value is Readonly<Record<string, CrystalAttrValue>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** `value` when it is an inline Token reference (`"{space.md}"`), else `null`. */
export function inlineReference(
  value: CrystalAttrValue | undefined,
): string | null {
  return typeof value === 'string' &&
    value.trim().startsWith('{') &&
    asPureReference(value) !== null
    ? value
    : null;
}

function pureSource(value: CrystalAttrValue | undefined): string | null {
  return object(value) && Object.keys(value).length === 1
    ? inlineReference(value.source)
    : null;
}

function singleItem(
  value: CrystalAttrValue | undefined,
): Readonly<Record<string, CrystalAttrValue>> | null {
  return Array.isArray(value) && value.length === 1 && object(value[0])
    ? value[0]
    : null;
}

function newPaintItem(
  kind: 'fill' | 'stroke',
): Record<string, CrystalAttrValue> {
  const color = hexToRgba('#000000');
  return (kind === 'fill'
    ? { ...solidFill(color), referenceId: 'fill' }
    : { ...createDefaultStroke(), referenceId: 'stroke' }) as unknown as Record<
    string,
    CrystalAttrValue
  >;
}

/**
 * Lower authoring sugar into the existing concrete attributes + valueSources.
 * No Token evaluation happens here: the canonical engine write settles sources.
 * Live fragment callers pass the node they read so unresolved Tokens keep their
 * last value and collection sources keep their stable referenceId.
 */
export function lowerInlineReferences(
  attrs: CrystalAttrs,
  fallbackAttrs: CrystalAttrs = {},
): { attrs: CrystalAttrs; errors: readonly InlineReferenceError[] } {
  const references: [string, string][] = [];
  for (const attr of Object.keys(attrs)) {
    if (attr === 'name') continue;
    const source = inlineReference(attrs[attr]);
    if (source !== null) references.push([attr, source]);
  }
  if (references.length === 0) return { attrs, errors: [] };
  const result: Record<string, CrystalAttrValue> = { ...attrs };
  const bindings: Record<string, CrystalAttrValue> = object(attrs.bind)
    ? { ...attrs.bind }
    : {};
  const lastBindings = object(fallbackAttrs.bind) ? fallbackAttrs.bind : {};
  const errors: InlineReferenceError[] = [];
  const add = (attr: string, key: string, source: string): void => {
    if (
      Object.hasOwn(bindings, key) &&
      !sameCanonical(bindings[key], { source })
    ) {
      errors.push({
        attr,
        message: `${attr}: conflicts with explicit bind target "${key}"`,
      });
      return;
    }
    bindings[key] = { source };
  };
  const paintItem = (
    kind: 'fill' | 'stroke',
  ): Record<string, CrystalAttrValue> => {
    const current = singleItem(result[kind]);
    const previous = singleItem(fallbackAttrs[kind]);
    const item = { ...(current ?? previous ?? newPaintItem(kind)) };
    const literal =
      typeof result[kind] === 'string' && inlineReference(result[kind]) === null
        ? result[kind]
        : fallbackAttrs[kind];
    if (
      !current &&
      !previous &&
      typeof literal === 'string' &&
      /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(literal)
    ) {
      item.paint = {
        type: 'solid',
        color: hexToRgba(literal),
      } as unknown as CrystalAttrValue;
    }
    if (kind === 'stroke') {
      if (typeof result.strokeWidth === 'number')
        item.weight = uniformValue(
          result.strokeWidth,
        ) as unknown as CrystalAttrValue;
      if (typeof result.strokeAlign === 'string')
        item.position = result.strokeAlign;
    }
    if (typeof item.referenceId !== 'string' || item.referenceId === '')
      item.referenceId = kind;
    return item;
  };

  // Paint before width: both shorthand attributes address the same stroke item.
  for (const kind of ['fill', 'stroke'] as const) {
    const source = inlineReference(attrs[kind]);
    if (source === null) continue;
    const item = paintItem(kind);
    result[kind] = [item];
    if (kind === 'stroke') {
      if (inlineReference(attrs.strokeWidth) === null)
        delete result.strokeWidth;
      delete result.strokeAlign;
    }
    add(kind, `${kind}:${String(item.referenceId)}:paint`, source);
  }
  for (const [attr, source] of references) {
    if (attr === 'fill' || attr === 'stroke') continue;
    const scalar = Object.hasOwn(SCALARS, attr) ? SCALARS[attr] : undefined;
    if (scalar) {
      const last = fallbackAttrs[attr];
      if (last !== undefined) result[attr] = last;
      // Bound to this same Token already, at a value the source leaves out: still left out.
      else if (sameCanonical(lastBindings[scalar.key], { source }))
        delete result[attr];
      else result[attr] = scalar.fallback;
      add(attr, scalar.key, source);
      continue;
    }
    if (attr === 'padding') {
      result.padding = fallbackAttrs.padding ?? 0;
      for (const key of PADDING_KEYS) add(attr, key, source);
      continue;
    }
    if (attr === 'strokeWidth') {
      const item = paintItem('stroke');
      result.stroke = [item];
      delete result.strokeWidth;
      delete result.strokeAlign;
      add(attr, `stroke:${String(item.referenceId)}:width`, source);
      continue;
    }
    if (Object.hasOwn(INLINE_TEXT_FIELDS, attr)) {
      const field = INLINE_TEXT_FIELDS[attr as keyof typeof INLINE_TEXT_FIELDS];
      delete result[attr];
      add(attr, `text:${field}`, source);
      continue;
    }
    errors.push({
      attr,
      message: `${attr}: inline Token references are not supported for this attribute`,
    });
  }
  if (Object.keys(bindings).length > 0) result.bind = bindings;
  return { attrs: result, errors };
}

function plainPaintItem(
  item: Readonly<Record<string, CrystalAttrValue>>,
  kind: 'fill' | 'stroke',
): boolean {
  if (
    !object(item.paint) ||
    item.paint.type !== 'solid' ||
    item.opacity !== 1 ||
    item.visible !== true ||
    item.blendMode !== undefined
  )
    return false;
  if (
    kind === 'stroke' &&
    (!object(item.weight) ||
      item.weight.kind !== 'uniform' ||
      item.dashPattern !== undefined ||
      item.dashCap !== undefined ||
      item.dashOffset !== undefined)
  )
    return false;
  return typeof item.referenceId === 'string' && item.referenceId !== '';
}

/**
 * Compact agent reads. This view is reversible with lowerInlineReferences ONLY
 * when the original attrs are supplied as source context; standalone file
 * export must keep its concrete fallback values and collection identities.
 */
export function compactInlineReferences(attrs: CrystalAttrs): CrystalAttrs {
  if (!object(attrs.bind)) return attrs;
  const result: Record<string, CrystalAttrValue> = { ...attrs };
  const bindings: Record<string, CrystalAttrValue> = { ...attrs.bind };
  for (const [attr, scalar] of Object.entries(SCALARS)) {
    const source = pureSource(bindings[scalar.key]);
    if (source !== null) {
      result[attr] = source;
      delete bindings[scalar.key];
    }
  }
  for (const [attr, field] of Object.entries(INLINE_TEXT_FIELDS)) {
    const key = `text:${field}`;
    const source = pureSource(bindings[key]);
    if (source !== null) {
      result[attr] = source;
      delete bindings[key];
    }
  }
  const padding = PADDING_KEYS.map((key) => pureSource(bindings[key]));
  if (padding[0] !== null && padding.every((source) => source === padding[0])) {
    result.padding = padding[0]!;
    for (const key of PADDING_KEYS) delete bindings[key];
  }
  for (const kind of ['fill', 'stroke'] as const) {
    const item = singleItem(attrs[kind]);
    if (!item || !plainPaintItem(item, kind)) continue;
    const paintKey = `${kind}:${String(item.referenceId)}:paint`;
    const source = pureSource(bindings[paintKey]);
    // Additional item-level sources still need their visible target identity.
    const widthKey = `stroke:${String(item.referenceId)}:width`;
    const allowed = new Set(
      kind === 'stroke' ? [paintKey, widthKey] : [paintKey],
    );
    if (
      Object.keys(bindings).some(
        (key) =>
          key.startsWith(`${kind}:${String(item.referenceId)}:`) &&
          !allowed.has(key),
      )
    )
      continue;
    const widthSource =
      kind === 'stroke' ? pureSource(bindings[widthKey]) : null;
    if (
      source !== null &&
      (bindings[widthKey] === undefined ||
        widthSource !== null ||
        kind === 'fill')
    ) {
      result[kind] = source;
      delete bindings[paintKey];
      if (kind === 'stroke' && object(item.weight)) {
        if (widthSource !== null) {
          result.strokeWidth = widthSource;
          delete bindings[widthKey];
        } else if (item.weight.value !== 1)
          result.strokeWidth = item.weight.value!;
        if (item.position !== 'center') result.strokeAlign = item.position!;
      }
    }
  }
  if (Object.keys(bindings).length === 0) delete result.bind;
  else result.bind = bindings;
  return result;
}

/**
 * The attribute whose value a `bind` key drives, or `null` when no single attribute owns it
 * (text marks, item fields other than paint). Writing an attribute anew replaces the
 * bindings it owns, so an edit of `fill` cannot leave the previous fill's token in force.
 */
export function bindKeyAttribute(key: string): string | null {
  const kind = /^(fill|stroke|effect):/.exec(key)?.[1];
  if (kind) return kind === 'effect' ? 'effects' : kind;
  if (PADDING_KEYS.includes(key)) return 'padding';
  for (const [attr, scalar] of Object.entries(SCALARS))
    if (scalar.key === key) return attr;
  return null;
}
