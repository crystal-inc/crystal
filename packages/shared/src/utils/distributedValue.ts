import type { CornerValues } from './cornerValues';
import type { EdgeValues } from './edgeValues';

export interface UniformValue<T> {
  readonly kind: 'uniform';
  readonly value: T;
}

export interface PerSideValue<T> {
  readonly kind: 'per-side';
  readonly values: EdgeValues<T>;
}

export interface PerCornerValue<T> {
  readonly kind: 'per-corner';
  readonly values: CornerValues<T>;
}

export function uniformValue<T>(value: T): UniformValue<T> {
  return { kind: 'uniform', value };
}

export function perSideValue<T>(values: EdgeValues<T>): PerSideValue<T> {
  return {
    kind: 'per-side',
    values: {
      top: values.top,
      right: values.right,
      bottom: values.bottom,
      left: values.left,
    },
  };
}

export function perCornerValue<T>(values: CornerValues<T>): PerCornerValue<T> {
  return {
    kind: 'per-corner',
    values: {
      topLeft: values.topLeft,
      topRight: values.topRight,
      bottomRight: values.bottomRight,
      bottomLeft: values.bottomLeft,
    },
  };
}
