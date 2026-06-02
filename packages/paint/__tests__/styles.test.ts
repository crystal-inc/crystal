import { describe, expect, it } from 'vitest';
import { solidFill } from '../src/styles/defaults';
import type { RGBA } from '../src/types';

const RED: RGBA = { r: 1, g: 0, b: 0, a: 1 };

describe('solidFill', () => {
  it('wraps a color in a solid paint with default opacity and visibility', () => {
    expect(solidFill(RED)).toEqual({
      paint: { type: 'solid', color: RED },
      opacity: 1,
      visible: true,
    });
  });

  it('copies the color so the caller cannot mutate the fill through its input', () => {
    const paint = solidFill(RED).paint;
    expect(paint).toEqual({ type: 'solid', color: RED });
    // Defensive copy — equal by value, but a DIFFERENT reference (matches
    // createDefaultFill), so the fill written onto a CRDT node never aliases the
    // caller's mutable RGBA.
    if (paint.type !== 'solid') throw new Error('expected a solid paint');
    expect(paint.color).not.toBe(RED);
  });

  it('applies an opacity override', () => {
    expect(solidFill(RED, { opacity: 0.5 })).toEqual({
      paint: { type: 'solid', color: RED },
      opacity: 0.5,
      visible: true,
    });
  });

  it('applies a visible override', () => {
    expect(solidFill(RED, { visible: false })).toEqual({
      paint: { type: 'solid', color: RED },
      opacity: 1,
      visible: false,
    });
  });

  it('omits blendMode when not provided', () => {
    expect('blendMode' in solidFill(RED)).toBe(false);
  });

  it('includes blendMode when provided', () => {
    expect(solidFill(RED, { blendMode: 'multiply' })).toEqual({
      paint: { type: 'solid', color: RED },
      opacity: 1,
      visible: true,
      blendMode: 'multiply',
    });
  });
});
