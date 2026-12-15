import { describe, it, expect } from 'vitest';
import { parseSync } from 'svgson';
import {
  convertLinearGradient,
  convertRadialGradient,
} from '../../src/svg-import/convertGradient';

const redBlue =
  '<stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/>';
const square = { width: 100, height: 100 };

describe('SVG stop fix-up', () => {
  it('raises an out-of-order offset to the previous one and clamps stop-opacity', () => {
    const [gradient] = parseSync(`<svg><defs><linearGradient>
      <stop offset="0.6" stop-color="red" stop-opacity="1.5"/>
      <stop offset="0.2" stop-color="blue" stop-opacity="-1"/>
      <stop offset="1.4" stop-color="lime"/>
    </linearGradient></defs></svg>`).children[0]!.children;
    const stops = convertLinearGradient(gradient!, square, 1)!.stops;
    expect(stops.map((stop) => stop.position)).toEqual([0.6, 0.6, 1]);
    expect(stops.map((stop) => stop.color.a)).toEqual([1, 0, 1]);
    expect(stops.every((stop) => stop.id.length > 0)).toBe(true);
  });
});

describe('convertLinearGradient', () => {
  it('resolves default, authored, transformed and user-space angles with their own stops', () => {
    const definitions = parseSync(`<svg><defs>
      <linearGradient id="default">${redBlue}</linearGradient>
      <linearGradient id="diagonal" x1="0" y1="0" x2="1" y2="1">${redBlue}</linearGradient>
      <linearGradient id="rotated" gradientTransform="rotate(90)">${redBlue}</linearGradient>
      <linearGradient id="user-space" x1="0" y1="0" x2="50" y2="50" gradientUnits="userSpaceOnUse">${redBlue}</linearGradient>
      <linearGradient id="alpha"><stop offset="0" stop-color="red" stop-opacity="0.5"/><stop offset="1" stop-color="blue"/></linearGradient>
      <linearGradient id="inline"><stop offset="0" style="stop-color: red; stop-opacity: 0.5"/><stop offset="1" stop-color="blue"/></linearGradient>
      <linearGradient id="empty"/>
    </defs></svg>`).children[0]!.children;
    const [normal, diagonal, rotated, userSpace, alpha, inline, empty] =
      definitions;
    const ordinary = convertLinearGradient(normal!, square, 1);
    expect(ordinary?.type).toBe('linear-gradient');
    expect(ordinary?.angle).toBeCloseTo(0, 1);
    expect(ordinary?.stops).toHaveLength(2);
    expect(convertLinearGradient(diagonal!, square, 1)?.angle).toBeCloseTo(
      45,
      1,
    );
    expect(convertLinearGradient(rotated!, square, 1)?.angle).toBeCloseTo(
      90,
      1,
    );
    expect(
      convertLinearGradient(userSpace!, { width: 200, height: 100 }, 1)?.angle,
    ).toBeCloseTo(45, 1);
    expect(
      convertLinearGradient(alpha!, square, 1)?.stops[0]?.color.a,
    ).toBeCloseTo(0.5, 2);
    const styled = convertLinearGradient(inline!, square, 1)?.stops[0]?.color;
    expect(styled?.r).toBeCloseTo(1, 2);
    expect(styled?.a).toBeCloseTo(0.5, 2);
    expect(convertLinearGradient(empty!, square, 1)).toBeUndefined();
  });
});

describe('convertRadialGradient', () => {
  it('normalizes default, box-space and user-space center and radius independently', () => {
    const definitions = parseSync(`<svg><defs>
      <radialGradient id="default">${redBlue}</radialGradient>
      <radialGradient id="box-space" gradientTransform="translate(0.2 0.3)">${redBlue}</radialGradient>
      <radialGradient id="user-space" cx="50" cy="50" r="25" gradientUnits="userSpaceOnUse" gradientTransform="translate(20 30)">${redBlue}</radialGradient>
    </defs></svg>`).children[0]!.children;
    const [normal, boxSpace, userSpace] = definitions;
    const ordinary = convertRadialGradient(normal!, square, 1);
    expect(ordinary?.type).toBe('radial-gradient');
    expect(ordinary?.center).toEqual({ x: 0.5, y: 0.5 });
    expect(ordinary?.radius.x).toBeCloseTo(0.5, 2);
    expect(ordinary?.stops).toHaveLength(2);
    const box = convertRadialGradient(boxSpace!, square, 1);
    expect(box?.center.x).toBeCloseTo(0.7, 5);
    expect(box?.center.y).toBeCloseTo(0.8, 5);
    const absolute = convertRadialGradient(userSpace!, square, 1);
    expect(absolute?.center.x).toBeCloseTo(0.7, 5);
    expect(absolute?.center.y).toBeCloseTo(0.8, 5);
    expect(absolute?.radius.x).toBeCloseTo(0.25, 5);
  });
});
