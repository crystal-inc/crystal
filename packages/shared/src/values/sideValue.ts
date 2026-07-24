import {
  createDistributedValueOperations,
  type PartValue,
  type UniformValue,
} from './distributedValue';

export const SIDE_KEYS = ['top', 'right', 'bottom', 'left'] as const;

export type Side = (typeof SIDE_KEYS)[number];
export type SideValues<T> = Readonly<Record<Side, T>>;
export type PerSideValue<T> = PartValue<SideValues<T>, 'per-side'>;
export type SideValue<T> = UniformValue<T> | PerSideValue<T>;

const operations = createDistributedValueOperations('per-side', SIDE_KEYS);

export const perSideValue = <T>(values: SideValues<T>): PerSideValue<T> =>
  operations.perValue(values);

export const uniformSides = <T>(value: T): SideValues<T> => ({
  top: value,
  right: value,
  bottom: value,
  left: value,
});

export const sideValueAt = <T>(value: SideValue<T>, side: Side): T =>
  operations.valueAt(value, side);

export const expandSideValue = <T>(value: SideValue<T>): SideValues<T> =>
  operations.expand(value);

export const withSideValue = <T>(
  value: SideValue<T>,
  side: Side,
  next: T,
): PerSideValue<T> => operations.withValue(value, side, next);

export const mapSides = <T, U>(
  values: SideValues<T>,
  map: (value: T, side: Side) => U,
): SideValues<U> => operations.mapValues(values, map);

export const mapSideValue = <T, U>(
  value: SideValue<T>,
  map: (part: T, side?: Side) => U,
): SideValue<U> => operations.mapValue(value, map);

export const cloneSideValue = <T>(value: SideValue<T>): SideValue<T> =>
  operations.cloneValue(value);

export const sideValuesEqual = <T>(
  a: SideValues<T>,
  b: SideValues<T>,
  equal?: (left: T, right: T) => boolean,
): boolean => operations.valuesEqual(a, b, equal);

export const sideValueEqual = <T>(
  a: SideValue<T>,
  b: SideValue<T>,
  equal?: (left: T, right: T) => boolean,
): boolean => operations.valueEqual(a, b, equal);

export const isPerSideValue = <T>(
  value: SideValue<T>,
): value is PerSideValue<T> => operations.isPerValue(value);
