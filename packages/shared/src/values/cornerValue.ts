import {
  createDistributedValueOperations,
  type PartValue,
  type UniformValue,
} from './distributedValue';

export const CORNER_KEYS = [
  'topLeft',
  'topRight',
  'bottomRight',
  'bottomLeft',
] as const;

export type Corner = (typeof CORNER_KEYS)[number];
export type CornerValues<T> = Readonly<Record<Corner, T>>;
export type CornerTuple<T> = readonly [T, T, T, T];
export type PerCornerValue<T> = PartValue<CornerValues<T>, 'per-corner'>;
export type CornerValue<T> = UniformValue<T> | PerCornerValue<T>;

const operations = createDistributedValueOperations('per-corner', CORNER_KEYS);

export const perCornerValue = <T>(values: CornerValues<T>): PerCornerValue<T> =>
  operations.perValue(values);

export const uniformCorners = <T>(value: T): CornerValues<T> => ({
  topLeft: value,
  topRight: value,
  bottomRight: value,
  bottomLeft: value,
});

export const cornerValueAt = <T>(value: CornerValue<T>, corner: Corner): T =>
  operations.valueAt(value, corner);

export const expandCornerValue = <T>(value: CornerValue<T>): CornerValues<T> =>
  operations.expand(value);

export const withCornerValue = <T>(
  value: CornerValue<T>,
  corner: Corner,
  next: T,
): PerCornerValue<T> => operations.withValue(value, corner, next);

export const mapCorners = <T, U>(
  values: CornerValues<T>,
  map: (value: T, corner: Corner) => U,
): CornerValues<U> => operations.mapValues(values, map);

export const mapCornerValue = <T, U>(
  value: CornerValue<T>,
  map: (part: T, corner?: Corner) => U,
): CornerValue<U> => operations.mapValue(value, map);

export const cloneCornerValue = <T>(value: CornerValue<T>): CornerValue<T> =>
  operations.cloneValue(value);

export const cornerValuesEqual = <T>(
  a: CornerValues<T>,
  b: CornerValues<T>,
  equal?: (left: T, right: T) => boolean,
): boolean => operations.valuesEqual(a, b, equal);

export const cornerValueEqual = <T>(
  a: CornerValue<T>,
  b: CornerValue<T>,
  equal?: (left: T, right: T) => boolean,
): boolean => operations.valueEqual(a, b, equal);

export const isPerCornerValue = <T>(
  value: CornerValue<T>,
): value is PerCornerValue<T> => operations.isPerValue(value);

export const cornersFromTuple = <T>(
  tuple: CornerTuple<T>,
): CornerValues<T> => ({
  topLeft: tuple[0],
  topRight: tuple[1],
  bottomRight: tuple[2],
  bottomLeft: tuple[3],
});

export const cornersToTuple = <T>(values: CornerValues<T>): [T, T, T, T] => [
  values.topLeft,
  values.topRight,
  values.bottomRight,
  values.bottomLeft,
];
