import { describe, expect, it } from 'vitest';
import {
  isUniformValue,
  uniformValue,
  uniformValueOrNull,
  type CornerValue,
  type SideValue,
} from '../../src';

describe('distributed values', () => {
  it('constructs and narrows a uniform value independently of its distribution', () => {
    const side: SideValue<string> = uniformValue('side');
    const corner: CornerValue<string> = uniformValue('corner');

    expect(isUniformValue(side)).toBe(true);
    expect(isUniformValue(corner)).toBe(true);
    expect(uniformValueOrNull(side)).toBe('side');
    expect(uniformValueOrNull(corner)).toBe('corner');
  });
});
