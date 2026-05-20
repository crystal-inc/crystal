import { describe, it, expect } from 'vitest';
import { convertLinearGradient, convertRadialGradient } from '../../src/svg-import/convertGradient';
import { parseSync } from 'svgson';

function defNode(svg: string) {
  const ast = parseSync(svg);
  return ast.children[0]!.children[0]!;
}

describe('convertLinearGradient', () => {
  it('default angle is 0° (left → right) for objectBoundingBox', () => {
    const node = defNode(`<svg><defs><linearGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs></svg>`);
    const paint = convertLinearGradient(node, { width: 100, height: 100 }, 1);
    expect(paint).toBeDefined();
    expect(paint!.type).toBe('linear-gradient');
    expect(paint!.angle).toBeCloseTo(0, 1);
    expect(paint!.stops).toHaveLength(2);
  });

  it('angle for diagonal 0,0 → 100%,100% (objectBoundingBox)', () => {
    const node = defNode(`<svg><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs></svg>`);
    const paint = convertLinearGradient(node, { width: 100, height: 100 }, 1);
    expect(paint!.angle).toBeCloseTo(45, 1);
  });

  it('stop-opacity multiplies into stop color alpha', () => {
    const node = defNode(`<svg><defs><linearGradient id="g"><stop offset="0" stop-color="red" stop-opacity="0.5"/><stop offset="1" stop-color="blue"/></linearGradient></defs></svg>`);
    const paint = convertLinearGradient(node, { width: 100, height: 100 }, 1);
    expect(paint!.stops[0]!.color.a).toBeCloseTo(0.5, 2);
  });

  it('applies gradientTransform rotation to angle', () => {
    const node = defNode(`<svg><defs><linearGradient id="g" gradientTransform="rotate(90)"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs></svg>`);
    const paint = convertLinearGradient(node, { width: 100, height: 100 }, 1);
    expect(paint!.angle).toBeCloseTo(90, 1);
  });

  it('uses userSpaceOnUse coords directly without bbox multiplication', () => {
    const node = defNode(`<svg><defs><linearGradient id="g" x1="0" y1="0" x2="50" y2="50" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs></svg>`);
    const paint = convertLinearGradient(node, { width: 100, height: 100 }, 1);
    // 0,0 → 50,50 is 45° regardless of element box (no bbox scaling in userSpace mode)
    expect(paint!.angle).toBeCloseTo(45, 1);
  });

  it('returns undefined when gradient has zero stops', () => {
    const node = defNode(`<svg><defs><linearGradient id="g"></linearGradient></defs></svg>`);
    const paint = convertLinearGradient(node, { width: 100, height: 100 }, 1);
    expect(paint).toBeUndefined();
  });

  it('reads stop-color and stop-opacity from inline style attribute', () => {
    const node = defNode(`<svg><defs><linearGradient id="g"><stop offset="0" style="stop-color: red; stop-opacity: 0.5"/><stop offset="1" stop-color="blue"/></linearGradient></defs></svg>`);
    const paint = convertLinearGradient(node, { width: 100, height: 100 }, 1);
    expect(paint!.stops[0]!.color.r).toBeCloseTo(1, 2);
    expect(paint!.stops[0]!.color.a).toBeCloseTo(0.5, 2);
  });
});

describe('convertRadialGradient', () => {
  it('returns radial-gradient paint with normalized center/radius', () => {
    const node = defNode(`<svg><defs><radialGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></radialGradient></defs></svg>`);
    const paint = convertRadialGradient(node, { width: 100, height: 100 }, 1);
    expect(paint).toBeDefined();
    expect(paint!.type).toBe('radial-gradient');
    expect(paint!.center).toEqual({ x: 0.5, y: 0.5 });
    expect(paint!.radius.x).toBeCloseTo(0.5, 2);
    expect(paint!.stops).toHaveLength(2);
  });

  it('applies gradientTransform translate in objectBoundingBox space', () => {
    // cx=0.5, cy=0.5 + translate(0.2, 0.3) → centre at 0.7, 0.8 (still in 0-1).
    const node = defNode(`<svg><defs><radialGradient id="g" gradientTransform="translate(0.2 0.3)"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></radialGradient></defs></svg>`);
    const paint = convertRadialGradient(node, { width: 100, height: 100 }, 1);
    expect(paint!.center.x).toBeCloseTo(0.7, 5);
    expect(paint!.center.y).toBeCloseTo(0.8, 5);
  });

  it('applies gradientTransform translate in userSpaceOnUse + normalises', () => {
    // cx=50, cy=50 in user units + translate(20, 30) → user-space (70, 80),
    // normalised against 100×100 bbox → 0.7, 0.8.
    const node = defNode(`<svg><defs><radialGradient id="g" cx="50" cy="50" r="25" gradientUnits="userSpaceOnUse" gradientTransform="translate(20 30)"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></radialGradient></defs></svg>`);
    const paint = convertRadialGradient(node, { width: 100, height: 100 }, 1);
    expect(paint!.center.x).toBeCloseTo(0.7, 5);
    expect(paint!.center.y).toBeCloseTo(0.8, 5);
    expect(paint!.radius.x).toBeCloseTo(0.25, 5);
  });
});
