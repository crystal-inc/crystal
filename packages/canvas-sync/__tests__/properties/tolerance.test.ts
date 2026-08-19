import { describe, expect, it } from 'vitest';
import {
  SYNC_PROPERTY_TOLERANCE,
  SYNC_PROPERTY_TYPES,
  sameValue,
  toleranceFor,
  type SyncProperty,
} from '../../src/properties';

describe('synced property types', () => {
  it('gives every carried property a type, so a new one cannot arrive untyped', () => {
    const properties: readonly SyncProperty[] = ['x', 'y', 'name', 'kind'];
    for (const property of properties) {
      expect(SYNC_PROPERTY_TYPES[property]).toBeDefined();
    }
  });

  it('has no single epsilon that could be applied to every property', () => {
    // The point of the table: `name` is not measured, so there is no number a
    // global tolerance could hold that would also be right for it. A build that
    // ever reduces this to one epsilon fails here.
    expect(toleranceFor('x')).toBe(0.001);
    expect(toleranceFor('y')).toBe(0.001);
    expect(toleranceFor('name')).toBeNull();
    expect(toleranceFor('kind')).toBeNull();
  });

  it('keys the tolerance on the property TYPE, not on the property', () => {
    expect(SYNC_PROPERTY_TYPES.x).toBe(SYNC_PROPERTY_TYPES.y);
    expect(toleranceFor('x')).toBe(SYNC_PROPERTY_TOLERANCE['length-px']);
  });
});

describe('sameValue', () => {
  it('reads a transform-normalized length back as the same length', () => {
    expect(sameValue('x', 100, 99.99999)).toBe(true);
    expect(sameValue('y', 40, 40.000004)).toBe(true);
  });

  it('still sees a real nudge in a length', () => {
    expect(sameValue('x', 100, 100.5)).toBe(false);
    expect(sameValue('x', 100, 100.002)).toBe(false);
  });

  it('puts the boundary either side of the tolerance', () => {
    // The exact boundary is deliberately not pinned: `100.001 - 100` is
    // `0.0010000000000047748` in binary floating point, so a test on the knife
    // edge would be asserting the representation rather than the unit.
    expect(sameValue('x', 100, 100.0009)).toBe(true);
    expect(sameValue('x', 100, 100.0011)).toBe(false);
  });

  it('compares an unmeasured property exactly, however small the difference', () => {
    // The same 0.0005 that is noise in a pixel has no meaning at all here: a
    // name differing by one character is a rename, not a rounding.
    expect(sameValue('name', 'Hero', 'Hero ')).toBe(false);
    expect(sameValue('name', 'Hero', 'Hero')).toBe(true);
    expect(sameValue('kind', 'rectangle', 'ellipse')).toBe(false);
  });

  it('refuses to compare across value shapes rather than coercing', () => {
    expect(sameValue('x', 100, '100' as unknown as number)).toBe(false);
    expect(sameValue('name', 'Hero' as unknown as string, 7 as unknown as string)).toBe(false);
  });

  it('never calls two non-finite lengths equal', () => {
    expect(sameValue('x', Number.NaN, Number.NaN)).toBe(false);
    expect(sameValue('x', Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('lets a caller widen ONE type without touching the others', () => {
    const loose = { 'length-px': 1 } as const;
    expect(sameValue('x', 100, 100.5, loose)).toBe(true);
    expect(sameValue('name', 'Hero', 'Hero ', loose)).toBe(false);
  });
});
