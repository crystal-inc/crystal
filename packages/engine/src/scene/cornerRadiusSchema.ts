import { perCornerValue, uniformValue } from '@repo/shared';
import type { CornerRadius } from '../nodes/types';
import { SceneSchemaError } from './errors';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value);
  return (
    actual.length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function isRadius(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function decodeCornerRadius(raw: unknown): CornerRadius {
  if (
    isRecord(raw) &&
    raw.kind === 'uniform' &&
    hasExactKeys(raw, ['kind', 'value']) &&
    isRadius(raw.value)
  ) {
    return uniformValue(raw.value);
  }
  if (
    isRecord(raw) &&
    raw.kind === 'per-corner' &&
    hasExactKeys(raw, ['kind', 'values']) &&
    isRecord(raw.values)
  ) {
    const values = raw.values;
    if (
      hasExactKeys(values, [
        'topLeft',
        'topRight',
        'bottomRight',
        'bottomLeft',
      ]) &&
      isRadius(values.topLeft) &&
      isRadius(values.topRight) &&
      isRadius(values.bottomRight) &&
      isRadius(values.bottomLeft)
    ) {
      return perCornerValue({
        topLeft: values.topLeft,
        topRight: values.topRight,
        bottomRight: values.bottomRight,
        bottomLeft: values.bottomLeft,
      });
    }
  }
  throw new SceneSchemaError({
    kind: 'InvalidCornerRadius',
    component: 'cornerRadius',
    value: raw,
  });
}
