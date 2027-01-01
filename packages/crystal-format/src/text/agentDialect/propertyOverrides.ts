import type { CrystalAttrValue, CrystalAttrs } from '../../model/types';

/**
 * An instance holds a component property's value in `props`, or, once a person sets it in
 * the panel, as an override on the instance itself, which wins. An agent reads and writes
 * one value: `showPropertyOverrides` puts the one in effect into `props`, and
 * `storePropertyOverrides` puts it back where the instance holds it, so the panel can still
 * reset it and a view read back unchanged is no change.
 */

const isRecord = (
  value: CrystalAttrValue | undefined,
): value is Readonly<Record<string, CrystalAttrValue>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The property an `overrides` entry on the instance itself addresses. */
export function overriddenPropertyId(
  entry: CrystalAttrValue,
): string | undefined {
  if (!isRecord(entry)) return undefined;
  const { layerPath, property } = entry;
  if (!Array.isArray(layerPath) || layerPath.length > 0) return undefined;
  if (
    !isRecord(property) ||
    property.kind !== 'component-field' ||
    property.component !== 'componentProperties'
  )
    return undefined;
  const path = property.path;
  if (!Array.isArray(path) || path.length !== 2 || path[0] !== 'values')
    return undefined;
  const id = path[1];
  return typeof id === 'string' ? id : undefined;
}

/** The value `entry` gives its property; `undefined` where it only takes one away. */
function givenValue(entry: CrystalAttrValue): string | boolean | undefined {
  const value = isRecord(entry) ? entry.value : undefined;
  if (!isRecord(value) || value.kind !== 'value') return undefined;
  return typeof value.value === 'string' || typeof value.value === 'boolean'
    ? value.value
    : undefined;
}

const withOverrideValue = (
  entry: CrystalAttrValue,
  value: CrystalAttrValue,
): CrystalAttrValue => ({
  ...(entry as Readonly<Record<string, CrystalAttrValue>>),
  value: { kind: 'value', value },
});

const overridesOf = (attrs: CrystalAttrs): readonly CrystalAttrValue[] =>
  Array.isArray(attrs.overrides) ? attrs.overrides : [];

const propsOf = (
  attrs: CrystalAttrs,
): Readonly<Record<string, CrystalAttrValue>> =>
  isRecord(attrs.props) ? attrs.props : {};

/** `attrs` with `props` and `overrides` replaced, each left out when it holds nothing. */
function withValues(
  attrs: CrystalAttrs,
  props: Readonly<Record<string, CrystalAttrValue>>,
  overrides: readonly CrystalAttrValue[],
): CrystalAttrs {
  const { props: _props, overrides: _overrides, ...rest } = attrs;
  return {
    ...rest,
    ...(Object.keys(props).length > 0 && { props }),
    ...(overrides.length > 0 && { overrides }),
  };
}

/** The instance as an agent reads it: the property values in effect, all in `props`. */
export function showPropertyOverrides(attrs: CrystalAttrs): CrystalAttrs {
  const props = { ...propsOf(attrs) };
  const others: CrystalAttrValue[] = [];
  let changed = false;
  for (const entry of overridesOf(attrs)) {
    const id = overriddenPropertyId(entry);
    const value = givenValue(entry);
    if (id === undefined || value === undefined) others.push(entry);
    if (id === undefined) continue;
    changed ||= value !== undefined || Object.hasOwn(props, id);
    if (value === undefined) delete props[id];
    else props[id] = value;
  }
  return changed ? withValues(attrs, props, others) : attrs;
}

/**
 * `attrs` as an agent wrote them, each value the `source` instance holds as an override
 * back in that override, at its place. One the text leaves out is gone; one the text
 * states as an override itself stays as written, except that a new value beside an
 * override that only takes the value away is given to it.
 */
export function storePropertyOverrides(
  attrs: CrystalAttrs,
  source: CrystalAttrs,
): CrystalAttrs {
  const values = propsOf(attrs);
  const hidden = propsOf(source);
  const props = { ...values };
  const overrides = [...overridesOf(attrs)];
  let changed = false;
  overridesOf(source).forEach((entry, index) => {
    const id = overriddenPropertyId(entry);
    if (id === undefined) return;
    const at = overrides.findIndex((own) => overriddenPropertyId(own) === id);
    const written = Object.hasOwn(values, id);
    if (at < 0 && !written) return;
    if (at < 0)
      overrides.splice(index, 0, withOverrideValue(entry, values[id]!));
    else if (written) {
      const stands = givenValue(overrides[at]!) !== undefined;
      if (stands || values[id] === hidden[id]) return;
      overrides[at] = withOverrideValue(entry, values[id]!);
    }
    // The agent never saw the value this override hides, so that one stays.
    if (Object.hasOwn(hidden, id)) props[id] = hidden[id]!;
    else delete props[id];
    changed = true;
  });
  return changed ? withValues(attrs, props, overrides) : attrs;
}

/** Sets property `id` where `overrides` states it; `undefined` when it does not. */
export function setStatedPropertyOverride(
  overrides: readonly CrystalAttrValue[],
  id: string,
  value: CrystalAttrValue,
): CrystalAttrValue[] | undefined {
  const sets = (entry: CrystalAttrValue) => overriddenPropertyId(entry) === id;
  return overrides.some(sets)
    ? overrides.map((entry) =>
        sets(entry) ? withOverrideValue(entry, value) : entry,
      )
    : undefined;
}
