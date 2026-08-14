import { describe, expect, it } from 'vitest';
import {
  snapBoundsToPixelGrid,
  snapNodeBoundsToPixelGrid,
} from '../../src/snapping/snapToPixelGrid';
import { createNode } from '../../src/nodes/factory';
import type { Bounds } from '../../src/geometry/types';

const FRACTIONAL: Bounds = { x: 10.3, y: 20.7, width: 100.4, height: 50.6 };

describe('snapBoundsToPixelGrid', () => {
  it('rounds x/y/width/height to nearest integer when enabled', () => {
    expect(snapBoundsToPixelGrid(FRACTIONAL, { enabled: true, alwaysSnap: false })).toEqual({
      x: 10,
      y: 21,
      width: 100,
      height: 51,
    });
  });

  it('passes bounds through unchanged when disabled and not alwaysSnap', () => {
    expect(snapBoundsToPixelGrid(FRACTIONAL, { enabled: false, alwaysSnap: false })).toEqual(
      FRACTIONAL,
    );
  });

  it('rounds when alwaysSnap is true even though preference is disabled', () => {
    expect(snapBoundsToPixelGrid(FRACTIONAL, { enabled: false, alwaysSnap: true })).toEqual({
      x: 10,
      y: 21,
      width: 100,
      height: 51,
    });
  });

  it('rounds negative coordinates correctly', () => {
    expect(
      snapBoundsToPixelGrid(
        { x: -10.6, y: -20.4, width: 30.5, height: 40.49 },
        { enabled: true, alwaysSnap: false },
      ),
    ).toEqual({ x: -11, y: -20, width: 31, height: 40 });
  });
});

describe('snapNodeBoundsToPixelGrid', () => {
  it('always rounds a frame even when the preference is off', () => {
    const frame = createNode('frame', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    expect(snapNodeBoundsToPixelGrid(FRACTIONAL, frame, false)).toEqual({
      x: 10,
      y: 21,
      width: 100,
      height: 51,
    });
  });

  it('always rounds a section even when the preference is off', () => {
    const section = createNode('section', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    expect(snapNodeBoundsToPixelGrid(FRACTIONAL, section, false)).toEqual({
      x: 10,
      y: 21,
      width: 100,
      height: 51,
    });
  });

  it('does NOT round a rect when the preference is off', () => {
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    expect(snapNodeBoundsToPixelGrid(FRACTIONAL, rect, false)).toEqual(FRACTIONAL);
  });

  it('rounds a rect when the preference is on', () => {
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    expect(snapNodeBoundsToPixelGrid(FRACTIONAL, rect, true)).toEqual({
      x: 10,
      y: 21,
      width: 100,
      height: 51,
    });
  });
});
