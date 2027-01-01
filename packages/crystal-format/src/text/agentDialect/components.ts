import { ATTR_BY_NAME, SUMMARY_ATTRS } from '../../model/attrs';
import { sameCanonical } from '../../model/canonical';
import type {
  CrystalAttrValue,
  CrystalAttrs,
  CrystalNode,
} from '../../model/types';
import { refused, type AgentAttrError } from './diagnostics';
import { AGENT_STROKE_ATTRS } from './paints/strokes';
import {
  setStatedPropertyOverride,
  storePropertyOverrides,
} from './propertyOverrides';

/**
 * Components in the agent dialect, which need the document around a node:
 *
 * - `<ComponentSet>` holding a single variant defaults `defaultVariant` to it.
 * - `<Instance of="…">` takes a set id (its default variant) or a variant id; `ofSet` is
 *   derived from the variant's set, and the view leaves it out wherever it derives. The view
 *   always prints `of` as the variant: a set id would change meaning when the set's default
 *   variant does.
 * - An instance takes its component's properties and its text layers as attributes, like
 *   props on a React element: a name the attribute table does not know resolves to (1) a
 *   property of the instance's set (`propDefs` by name, then by id) and its value goes to
 *   `props`, then (2) the `layer` id of a Text in the instance's variant and its value
 *   overrides that text's content (an `overrides` entry). A real attribute always wins over
 *   a property or layer of the same name; those stay in `props` / `overrides`. A property
 *   a person set in the panel reads and writes the same way (`propertyOverrides.ts`).
 */

/** Finds nodes and their children in the documents a text is read or printed against. */
export interface ComponentLookup {
  node(id: string): CrystalNode | undefined;
  children(node: CrystalNode): readonly CrystalNode[];
}

/** One attribute an instance carries beyond the attribute table, in written order. */
export type InstanceAttr = readonly [name: string, value: CrystalAttrValue];

const ATTR_NAME = /^[A-Za-z][A-Za-z0-9_.-]*$/;

const isRecord = (
  value: CrystalAttrValue | undefined,
): value is Readonly<Record<string, CrystalAttrValue>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function isComponentSet(node: CrystalNode): boolean {
  return (
    node.attrs.axes !== undefined || node.attrs.defaultVariant !== undefined
  );
}

function isVariant(node: CrystalNode): boolean {
  return !isComponentSet(node) && node.attrs.variant !== undefined;
}

/** The set's only variant, when it holds exactly one. */
function soleVariant(
  set: CrystalNode,
  lookup: ComponentLookup,
): CrystalNode | undefined {
  const variants = lookup.children(set).filter(isVariant);
  return variants.length === 1 ? variants[0] : undefined;
}

/** A name an attribute can carry that the attribute table does not claim. */
function freeAttrName(name: string): boolean {
  return (
    ATTR_NAME.test(name) &&
    name !== 'id' &&
    name !== 'name' &&
    !ATTR_BY_NAME.has(name) &&
    !AGENT_STROKE_ATTRS.includes(name) &&
    !SUMMARY_ATTRS.has(name)
  );
}

interface PropDef {
  readonly id: string;
  readonly name: string;
  readonly type: string;
}

function propDefs(set: CrystalNode | undefined): PropDef[] {
  const defs = set?.attrs.propDefs;
  if (!Array.isArray(defs)) return [];
  return defs.flatMap((def) =>
    isRecord(def) &&
    typeof def.id === 'string' &&
    typeof def.name === 'string' &&
    typeof def.type === 'string'
      ? [{ id: def.id, name: def.name, type: def.type }]
      : [],
  );
}

/** The def an attribute name means: by name first, then by id; one match only. */
function defFor(defs: readonly PropDef[], key: string): PropDef | undefined {
  const byName = defs.filter((def) => def.name === key);
  if (byName.length > 0) return byName.length === 1 ? byName[0] : undefined;
  const byId = defs.filter((def) => def.id === key);
  return byId.length === 1 ? byId[0] : undefined;
}

/** The attribute name a def prints under, when `defFor` reads it back to the same def. */
function attrNameForDef(
  defs: readonly PropDef[],
  def: PropDef,
): string | undefined {
  for (const name of [def.name, def.id])
    if (freeAttrName(name) && defFor(defs, name) === def) return name;
  return undefined;
}

function fitsDef(def: PropDef, value: CrystalAttrValue): boolean {
  return def.type === 'boolean'
    ? typeof value === 'boolean'
    : typeof value === 'string';
}

const CONTENT = { kind: 'text-field', field: 'content' } as const;

function contentOverride(layer: string, text: string): CrystalAttrValue {
  return {
    layerPath: [layer],
    property: CONTENT,
    value: { kind: 'value', value: text },
  };
}

/** The layer an `overrides` entry sets the text content of, at the variant's own level. */
function contentLayer(entry: CrystalAttrValue): string | undefined {
  if (!isRecord(entry)) return undefined;
  const path = entry.layerPath;
  if (!Array.isArray(path) || path.length !== 1) return undefined;
  const layer = path[0];
  return typeof layer === 'string' && sameCanonical(entry.property, CONTENT)
    ? layer
    : undefined;
}

/** The `layer` ids of the Texts a variant holds itself, not through a nested instance. */
function textLayers(
  variant: CrystalNode | undefined,
  lookup: ComponentLookup,
): Set<string> {
  const layers = new Set<string>();
  if (!variant) return layers;
  // In document order, so a diagnostic lists them as the variant shows them.
  const stack = [...lookup.children(variant)].reverse();
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.attrs.of !== undefined) continue;
    if (node.type === 'text' && typeof node.attrs.layer === 'string')
      layers.add(node.attrs.layer);
    stack.push(...[...lookup.children(node)].reverse());
  }
  return layers;
}

/** Parse side: a written `<ComponentSet>` with one variant names it its default. */
export function deriveDefaultVariant(
  set: CrystalNode,
  lookup: ComponentLookup,
): CrystalAttrs {
  if (set.attrs.defaultVariant !== undefined) return set.attrs;
  const only = soleVariant(set, lookup);
  return only ? { ...set.attrs, defaultVariant: only.id } : set.attrs;
}

/** Print side: a set's `defaultVariant` left out where `deriveDefaultVariant` restores it. */
export function printDefaultVariant(
  set: CrystalNode,
  attrs: CrystalAttrs,
  lookup: ComponentLookup,
): CrystalAttrs {
  if (attrs.defaultVariant === undefined || !isComponentSet(set)) return attrs;
  if (soleVariant(set, lookup)?.id !== attrs.defaultVariant) return attrs;
  const { defaultVariant: _derived, ...rest } = attrs;
  return rest;
}

/**
 * Parse side, for an `<Instance>` once the whole text is read: `of` a set lowered to its
 * default variant, `ofSet` derived, and every attribute beyond the table resolved to a
 * property value or a text layer's content. `source` is the instance the writer read.
 */
export function lowerInstanceAttrs(
  attrs: CrystalAttrs,
  extra: readonly InstanceAttr[],
  lookup: ComponentLookup,
  source?: CrystalNode,
): {
  readonly attrs: CrystalAttrs;
  readonly errors: readonly AgentAttrError[];
} {
  const out: Record<string, CrystalAttrValue> = { ...attrs };
  const errors: AgentAttrError[] = [];
  const target =
    typeof attrs.of === 'string' ? lookup.node(attrs.of) : undefined;
  if (target && isComponentSet(target)) {
    const variant = target.attrs.defaultVariant;
    if (typeof variant !== 'string')
      errors.push(
        refused(
          'of',
          'a variant id, or the id of a set with a default variant',
          attrs.of!,
        ),
      );
    else if (attrs.ofSet !== undefined && attrs.ofSet !== target.id)
      errors.push(
        refused('of', `a variant of ofSet "${String(attrs.ofSet)}"`, attrs.of!),
      );
    else {
      out.of = variant;
      out.ofSet = target.id;
    }
  } else if (target && target.parentId !== null) {
    // A variant's instance belongs to that variant's set: the renderer refuses any other
    // `ofSet`. A `set` that swaps `of` carries the element's old `ofSet` along, so the
    // variant's own set always wins.
    const set = lookup.node(target.parentId);
    if (set && isComponentSet(set)) out.ofSet = set.id;
  }
  const stored = (lowered: CrystalAttrs) => ({
    attrs: source ? storePropertyOverrides(lowered, source.attrs) : lowered,
    errors,
  });
  if (extra.length === 0) return stored(out);

  const set =
    typeof out.ofSet === 'string' ? lookup.node(out.ofSet) : undefined;
  const defs = propDefs(set);
  const variant = typeof out.of === 'string' ? lookup.node(out.of) : undefined;
  const layers = textLayers(variant, lookup);
  let props: Record<string, CrystalAttrValue> | undefined;
  let overrides: CrystalAttrValue[] | undefined;
  for (const [key, value] of extra) {
    const def = defFor(defs, key);
    if (def) {
      if (!fitsDef(def, value)) {
        errors.push(
          refused(
            key,
            def.type === 'boolean' ? '{true} or {false}' : 'a string',
            value,
            `the ${def.type} property "${def.name}"`,
          ),
        );
        continue;
      }
      const stated = setStatedPropertyOverride(
        overrides ?? (Array.isArray(out.overrides) ? out.overrides : []),
        def.id,
        value,
      );
      if (stated) {
        overrides = stated;
        continue;
      }
      props ??= isRecord(out.props) ? { ...out.props } : {};
      props[def.id] = value;
      continue;
    }
    if (layers.has(key)) {
      if (typeof value !== 'string') {
        errors.push(
          refused(key, 'a string', value, `the text of layer "${key}"`),
        );
        continue;
      }
      overrides ??= Array.isArray(out.overrides) ? [...out.overrides] : [];
      const entry = contentOverride(key, value);
      const at = overrides.findIndex((item) => contentLayer(item) === key);
      if (at === -1) overrides.push(entry);
      else overrides[at] = entry;
      continue;
    }
    const available = [
      ...defs.map((d) => attrNameForDef(defs, d) ?? d.id),
      ...layers,
    ];
    errors.push({
      attr: key,
      code: 'unknown-attr',
      message:
        `unknown attribute "${key}"` +
        (available.length > 0
          ? `: the instance's properties and text layers are ${available.map((name) => `"${name}"`).join(', ')}`
          : ': the instance has no properties or text layers'),
      expected: available.length > 0 ? available.join(' | ') : 'none',
      got: key,
    });
  }
  if (props) out.props = props;
  if (overrides) out.overrides = overrides;
  return stored(out);
}

/**
 * Print side, read back exactly by `lowerInstanceAttrs`: `ofSet` left out where it derives,
 * property values and the trailing run of text-content overrides spelled as attributes (in
 * array order, which parsing appends them in), the rest left in `props` / `overrides`.
 */
export function printInstanceAttrs(
  attrs: CrystalAttrs,
  lookup: ComponentLookup,
): { readonly attrs: CrystalAttrs; readonly extra: readonly InstanceAttr[] } {
  if (typeof attrs.of !== 'string') return { attrs, extra: [] };
  const out: Record<string, CrystalAttrValue> = { ...attrs };
  const variant = lookup.node(attrs.of);
  const parent =
    variant?.parentId != null ? lookup.node(variant.parentId) : undefined;
  if (
    variant &&
    isVariant(variant) &&
    parent &&
    isComponentSet(parent) &&
    attrs.ofSet === parent.id
  )
    delete out.ofSet;

  const set =
    typeof attrs.ofSet === 'string' ? lookup.node(attrs.ofSet) : undefined;
  const defs = propDefs(set);
  const extra: InstanceAttr[] = [];
  const claimed = new Set(defs.flatMap((def) => [def.name, def.id]));

  if (isRecord(attrs.props)) {
    const kept: Record<string, CrystalAttrValue> = {};
    for (const [id, value] of Object.entries(attrs.props)) {
      const def = defs.find((d) => d.id === id);
      const name = def && attrNameForDef(defs, def);
      if (def && name !== undefined && fitsDef(def, value))
        extra.push([name, value]);
      else kept[id] = value;
    }
    if (extra.length > 0) {
      if (Object.keys(kept).length > 0) out.props = kept;
      else delete out.props;
    }
  }

  if (Array.isArray(attrs.overrides) && attrs.overrides.length > 0) {
    const entries = attrs.overrides;
    const layers = textLayers(variant, lookup);
    let start = entries.length;
    const spelled = new Set<string>();
    while (start > 0) {
      const entry = entries[start - 1]!;
      const layer = contentLayer(entry);
      if (
        layer === undefined ||
        spelled.has(layer) ||
        claimed.has(layer) ||
        !freeAttrName(layer) ||
        !layers.has(layer)
      )
        break;
      const text = (entry as { value?: { value?: unknown } }).value?.value;
      if (
        typeof text !== 'string' ||
        !sameCanonical(entry, contentOverride(layer, text))
      )
        break;
      spelled.add(layer);
      start -= 1;
    }
    // A label replaces an earlier entry for its layer in place: spell only a run whose
    // layers no entry before it sets. Each pass moves `start` on, so this ends.
    for (let moved = true; moved;) {
      moved = false;
      const before = new Set(entries.slice(0, start).map(contentLayer));
      for (let index = start; index < entries.length; index += 1)
        if (before.has(contentLayer(entries[index]!))) {
          start = index + 1;
          moved = true;
          break;
        }
    }
    if (start < entries.length) {
      for (const entry of entries.slice(start)) {
        const layer = contentLayer(entry)!;
        const text = (entry as { value: { value: string } }).value.value;
        extra.push([layer, text]);
      }
      if (start > 0) out.overrides = entries.slice(0, start);
      else delete out.overrides;
    }
  }
  return { attrs: out, extra };
}
