import { describe, expect, it } from 'vitest';
import { rgbaToHex8 } from '@repo/paint';
import { formatResolved } from '@/features/editor/core/values/resolve/format';
import {
  formatResolvedValue,
  resolvedCellText,
} from '@/features/tokens/panel/domain/resolvedText';

describe('resolvedCellText', () => {
  it('formats colours as 8-digit hex and scalars through the shared formatter', () => {
    const blue = { r: 0.23, g: 0.36, b: 0.99, a: 1 };
    expect(resolvedCellText({ kind: 'Resolved', value: blue })).toEqual({
      text: rgbaToHex8(blue),
      unresolved: false,
    });
    expect(resolvedCellText({ kind: 'Resolved', value: 16 }).text).toBe(
      formatResolved(16),
    );
  });

  it('names every unresolved kind and marks it unresolved', () => {
    expect(resolvedCellText({ kind: 'Missing', path: 'a.b' })).toEqual({
      text: 'Missing “a.b”',
      unresolved: true,
    });
    expect(
      resolvedCellText({ kind: 'Cycle', path: 'a', cycle: ['a', 'b', 'a'] }),
    ).toEqual({ text: 'Reference cycle', unresolved: true });
    expect(
      resolvedCellText({ kind: 'Conflict', path: 'a', conflictingIds: [] }),
    ).toEqual({ text: 'Conflict at “a”', unresolved: true });
    expect(resolvedCellText({ kind: 'Invalid', reason: 'bad' })).toEqual({
      text: 'Invalid value',
      unresolved: true,
    });
  });

  it('summarises a shadow as the List tooltip did', () => {
    const shadow = {
      x: 0,
      y: 2,
      blur: 6,
      spread: 0,
      color: { r: 0, g: 0, b: 0, a: 0.2 },
    };
    expect(formatResolvedValue(shadow as never)).toBe(
      `0 2 6 0 ${rgbaToHex8(shadow.color)}`,
    );
  });
});
