import {
  perCornerValue,
  uniformValue,
  type CornerValues,
  type PerCornerValue,
  type UniformValue,
} from '@repo/shared';

export type CornerRadius = UniformValue<number> | PerCornerValue<number>;
export type CornerRadiusCorner = keyof CornerValues<number>;
export type CornerRadiusTuple = readonly [number, number, number, number];
export const CORNER_RADIUS_CORNERS = [
  'topLeft',
  'topRight',
  'bottomRight',
  'bottomLeft',
] as const satisfies readonly CornerRadiusCorner[];

export function cloneCornerRadius(radius: CornerRadius): CornerRadius {
  return radius.kind === 'uniform' ? uniformValue(radius.value) : perCornerValue(radius.values);
}

export function cornerRadiusFromTuple(values: CornerRadiusTuple): CornerRadius {
  return perCornerValue({
    topLeft: values[0],
    topRight: values[1],
    bottomRight: values[2],
    bottomLeft: values[3],
  });
}

export function cornerRadiusToTuple(radius: CornerRadius): [number, number, number, number] {
  if (radius.kind === 'uniform') {
    return [radius.value, radius.value, radius.value, radius.value];
  }
  return [
    radius.values.topLeft,
    radius.values.topRight,
    radius.values.bottomRight,
    radius.values.bottomLeft,
  ];
}

export function readCornerRadius(radius: CornerRadius, corner: CornerRadiusCorner): number {
  return radius.kind === 'uniform' ? radius.value : radius.values[corner];
}

export function withCornerRadius(
  radius: CornerRadius,
  corner: CornerRadiusCorner,
  value: number,
): CornerRadius {
  const values = radius.kind === 'uniform'
    ? { topLeft: radius.value, topRight: radius.value, bottomRight: radius.value, bottomLeft: radius.value }
    : radius.values;
  return perCornerValue({ ...values, [corner]: value });
}

export function mapCornerRadius(radius: CornerRadius, map: (value: number) => number): CornerRadius {
  if (radius.kind === 'uniform') return uniformValue(map(radius.value));
  return perCornerValue({
    topLeft: map(radius.values.topLeft),
    topRight: map(radius.values.topRight),
    bottomRight: map(radius.values.bottomRight),
    bottomLeft: map(radius.values.bottomLeft),
  });
}

export function cornerRadiusEqual(a: CornerRadius, b: CornerRadius): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'uniform' && b.kind === 'uniform') return a.value === b.value;
  if (a.kind === 'per-corner' && b.kind === 'per-corner') {
    return a.values.topLeft === b.values.topLeft
      && a.values.topRight === b.values.topRight
      && a.values.bottomRight === b.values.bottomRight
      && a.values.bottomLeft === b.values.bottomLeft;
  }
  return false;
}

export function isUniformCornerRadius(radius: CornerRadius): radius is UniformValue<number> {
  return radius.kind === 'uniform';
}

export function isPerCornerRadius(radius: CornerRadius): radius is PerCornerValue<number> {
  return radius.kind === 'per-corner';
}

/** Returns the scalar only when the value is explicitly in uniform mode. */
export function uniformCornerRadiusValue(radius: CornerRadius): number | null {
  return isUniformCornerRadius(radius) ? radius.value : null;
}
