import { generateId } from '@repo/shared';
import type {
  PropertyTarget,
  PropertyValue,
} from '../nodes/propertySchema/types';
import type { ValueSource } from '../nodes/types';

declare const componentLayerIdBrand: unique symbol;
declare const variantAxisIdBrand: unique symbol;

/** Persistent logical identity of a layer within one component family. */
export type ComponentLayerId = string & {
  readonly [componentLayerIdBrand]: true;
};

/** A logical route from an instance root to a rendered component layer. */
export type ComponentLayerPath = readonly ComponentLayerId[];

/** Persistent identity of one variant dimension on a component set. */
export type VariantAxisId = string & {
  readonly [variantAxisIdBrand]: true;
};

export interface VariantAxis {
  readonly id: VariantAxisId;
  readonly name: string;
  readonly values: readonly string[];
  readonly defaultValue: string;
}

/**
 * A stored variant value as text. A patch can write any JSON: `true` or `24` is
 * the value with that text, and what has none is no value.
 */
export function variantValueText(value: unknown): string | undefined {
  if (typeof value === 'boolean' || typeof value === 'number')
    return String(value);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** Whether a stored axis says what it is: a patch can write one of any shape. */
export function isVariantAxis(value: VariantAxis): boolean {
  const text = (field: unknown) => typeof field === 'string' && field !== '';
  return (
    [value.id, value.name, value.defaultValue].every(text) &&
    Array.isArray(value.values) &&
    value.values.every(text)
  );
}

/**
 * A stored axis with its values as text, each once and those that are no value
 * left out. One without a default has the one a new property gets. One that says
 * what it is already is returned as it is.
 */
export function axisInText(axis: VariantAxis): VariantAxis {
  const { values, defaultValue } = axis;
  if (isVariantAxis(axis) && new Set(values).size === values.length)
    return axis;
  const listed: readonly unknown[] = Array.isArray(values) ? values : [];
  return {
    ...axis,
    values: [
      ...new Set(listed.flatMap((value) => variantValueText(value) ?? [])),
    ],
    defaultValue: variantValueText(defaultValue) ?? INITIAL_VARIANT_VALUE,
  };
}

/**
 * Brand a validated persistence value at an Engine boundary. Identity remains
 * independent from mutable display names.
 */
export function componentLayerId(value: string): ComponentLayerId {
  if (value.length === 0)
    throw new Error('Component layer id must not be empty');
  return value as ComponentLayerId;
}

/** Brand a validated persisted variant-axis identity. */
export function variantAxisId(value: string): VariantAxisId {
  if (value.length === 0) throw new Error('Variant axis id must not be empty');
  return value as VariantAxisId;
}

export function generateComponentLayerId(): ComponentLayerId {
  return componentLayerId(generateId());
}

export function generateVariantAxisId(): VariantAxisId {
  return variantAxisId(generateId());
}

export interface NamedVariantBoundaryValue {
  readonly id: string;
  readonly name: string;
}

export interface EstablishedVariantIdentity {
  readonly axes: readonly VariantAxis[];
  readonly coordinatesByVariantId: Readonly<
    Record<string, Readonly<Record<VariantAxisId, string>>>
  >;
}

/** What a variant has on a property nothing gives it a value for. */
export const INITIAL_VARIANT_VALUE = 'Default';

/** The values a variant's name spells, by property name. */
function parseBoundaryVariantName(name: string): ReadonlyMap<string, string> {
  const coordinates = new Map<string, string>();
  for (const segment of name.split(',')) {
    const separator = segment.indexOf('=');
    if (separator === -1) continue;
    const axis = segment.slice(0, separator).trim();
    const value = segment.slice(separator + 1).trim();
    if (axis.length > 0 && value.length > 0) coordinates.set(axis, value);
  }
  return coordinates;
}

/**
 * The name that spells a variant's values out (`Size=Large, State=Hover`), as
 * {@link establishVariantIdentityFromNames} reads it. A label only: identity is
 * the coordinates.
 */
export function variantNameFromValues(
  axes: readonly VariantAxis[],
  coordinates: Readonly<Record<VariantAxisId, string>>,
): string {
  return axes
    .map((axis) => `${axis.name}=${coordinates[axis.id] ?? axis.defaultValue}`)
    .join(', ');
}

/**
 * Whether a variant is named after its values, however its name was typed: the
 * order of the properties and the spaces around them do not matter. Any other
 * name is one the designer chose.
 */
export function isVariantNamedAfterValues(
  name: string,
  axes: readonly VariantAxis[],
  coordinates: Readonly<Record<VariantAxisId, string>>,
): boolean {
  if (axes.length === 0) return false;
  if (name === variantNameFromValues(axes, coordinates)) return true;
  const spelled = parseBoundaryVariantName(name);
  return (
    name.split(',').length === axes.length &&
    axes.every(
      (axis) =>
        spelled.get(axis.name) === (coordinates[axis.id] ?? axis.defaultValue),
    )
  );
}

/**
 * Establish explicit identity once at an import/create boundary. Runtime code
 * consumes only the returned axes and coordinates and never reparses names.
 *
 * Where only some names spell properties, a variant whose name spells none has
 * that name as its value on the first one. The default's value there would be
 * another variant's, and an instance's menus could not reach this one.
 *
 * A property a name leaves out has the default variant's value, or
 * {@link INITIAL_VARIANT_VALUE} where the default variant leaves it out too.
 * Two names can still say the same then: `Size=Large` beside
 * `Size=Large, State=Hover`, where the default variant is a `State=Hover`.
 */
export function establishVariantIdentityFromNames(
  variants: readonly NamedVariantBoundaryValue[],
  defaultVariantId: string,
  createAxisId: (axisName: string) => VariantAxisId = () =>
    generateVariantAxisId(),
): EstablishedVariantIdentity {
  const spelled = variants.map((variant) =>
    parseBoundaryVariantName(variant.name),
  );
  const names = [...new Set(spelled.flatMap((values) => [...values.keys()]))];
  const parsed = variants.map((variant, index) => {
    const label = variant.name.trim();
    const values = spelled[index]!;
    return names.length > 0 && label !== '' && values.size === 0
      ? new Map([[names[0]!, label]])
      : values;
  });

  const defaultIndex = Math.max(
    0,
    variants.findIndex((variant) => variant.id === defaultVariantId),
  );
  const defaultCoordinates = parsed[defaultIndex];
  const axes = names.map((name): VariantAxis => {
    const defaultValue = defaultCoordinates?.get(name) ?? INITIAL_VARIANT_VALUE;
    const values = parsed.map((values) => values.get(name) ?? defaultValue);
    return {
      id: createAxisId(name),
      name,
      values: [...new Set(values)],
      defaultValue,
    };
  });
  const coordinatesByVariantId = Object.fromEntries(
    variants.map((variant, index) => [
      variant.id,
      Object.fromEntries(
        axes.map((axis) => [
          axis.id,
          parsed[index]?.get(axis.name) ?? axis.defaultValue,
        ]),
      ),
    ]),
  ) as Record<string, Record<VariantAxisId, string>>;

  return { axes, coordinatesByVariantId };
}

/**
 * Current normalized value for one canonical property on one logical layer.
 * The distributive conditional keeps property and value correlated.
 */
export type InstancePropertyOverride<
  Property extends PropertyTarget = PropertyTarget,
> = Property extends PropertyTarget
  ? {
      readonly layerPath: ComponentLayerPath;
      readonly property: Property;
      readonly value: SerializedPropertyValue<Property>;
    }
  : never;

/**
 * The complete current value owned by an instance override.
 *
 * `valueSource` is ownership metadata rather than edit history. Keeping it
 * beside the resolved value means a binding remains an explicit override even
 * when its current number happens to equal the component source.
 */
export type SerializedPropertyValue<
  Property extends PropertyTarget = PropertyTarget,
> =
  | {
      readonly kind: 'value';
      readonly value: Exclude<PropertyValue<Property>, undefined>;
      readonly valueSource?: ValueSource;
    }
  | (undefined extends PropertyValue<Property>
      ? { readonly kind: 'absent' }
      : never);

export interface InstanceOverridesComponent {
  readonly properties: readonly InstancePropertyOverride[];
}
