import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  between,
  cameraAt,
  keyframesAt,
  markStart,
  presence,
  startOf,
  track,
  typed,
} from '../../scenes/kit/runtime/timeline';

const animationOf = (target: Element) =>
  ({ effect: { target } }) as unknown as Animation;

describe('timeline helpers', () => {
  const original = Element.prototype.animate;
  beforeEach(() => {
    Element.prototype.animate = vi.fn(function (this: Element) {
      return {
        effect: { target: this },
        pause: vi.fn(),
      } as unknown as Animation;
    });
  });
  afterEach(() => {
    Element.prototype.animate = original;
    document.body.replaceChildren();
  });

  it('typed shows nothing before start and one more character per interval', () => {
    expect(typed('Pricing', 700, 32, 699)).toBe('');
    expect(typed('Pricing', 700, 32, 700 + 32 * 3)).toBe('Pri');
    expect(typed('Pricing', 700, 32, 99999)).toBe('Pricing');
  });

  it('startOf walks up to the nearest marked ancestor', () => {
    const parent = document.createElement('div');
    const child = document.createElement('span');
    parent.append(child);
    markStart(parent, 2500);
    expect(startOf(animationOf(child))).toBe(2500);
    expect(startOf(animationOf(document.createElement('i')))).toBe(0);
  });

  it('track returns a paused animation marked at its start', () => {
    const element = document.createElement('div');
    const animation = track(element, [{ opacity: 0 }, { opacity: 1 }], {
      start: 1200,
      duration: 300,
    });
    expect(animation.pause).toHaveBeenCalled();
    expect(startOf(animation)).toBe(1200);
  });

  it('presence adds the element inside its span and removes it outside, in both directions', () => {
    const host = document.createElement('div');
    const create = vi.fn(() => document.createElement('b'));
    const layer = presence([{ from: 1000, to: 2000, create, host }]);
    layer.sync(1500);
    const first = host.firstElementChild;
    expect(first).not.toBeNull();
    layer.sync(4000);
    expect(host.childElementCount).toBe(0);
    layer.sync(1500);
    expect(host.firstElementChild).toBe(first);
    expect(create).toHaveBeenCalledTimes(1);
    expect(startOf(animationOf(first as Element))).toBe(1000);
  });

  it('presence places its element on every sync inside its span', () => {
    const host = document.createElement('div');
    const place = vi.fn();
    const layer = presence([
      {
        from: 1000,
        to: 2000,
        create: () => document.createElement('b'),
        place,
        host,
      },
    ]);
    layer.sync(500);
    expect(place).not.toHaveBeenCalled();
    layer.sync(1500);
    layer.sync(1600);
    expect(place).toHaveBeenCalledTimes(2);
    expect(place).toHaveBeenLastCalledWith(host.firstElementChild);
  });

  it('keyframesAt places each step at its share of the scene and starts at 0', () => {
    const element = document.createElement('div');
    const animation = keyframesAt(element, 10000, [
      { at: 0, opacity: 0 },
      { at: 2500, opacity: 0, easing: 'ease' },
      { at: 3000, opacity: 1 },
      { at: 10000, opacity: 1 },
    ]);
    const [keyframes, options] = vi.mocked(Element.prototype.animate).mock
      .calls[0]!;
    expect(keyframes).toEqual([
      { offset: 0, opacity: 0 },
      { offset: 0.25, opacity: 0, easing: 'ease' },
      { offset: 0.3, opacity: 1 },
      { offset: 1, opacity: 1 },
    ]);
    expect(options).toMatchObject({ duration: 10000 });
    expect(startOf(animation)).toBe(0);
  });

  it('cameraAt eases between shots and holds outside them', () => {
    const shots = [
      { at: 1000, x: 0, y: 0, zoom: 1 },
      { at: 3000, x: -200, y: 100, zoom: 0.5 },
    ];
    expect(cameraAt(shots, 0)).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(cameraAt(shots, 2000)).toEqual({ x: -100, y: 50, zoom: 0.75 });
    expect(cameraAt(shots, 1500).x).toBeGreaterThan(-50);
    expect(cameraAt(shots, 9000)).toEqual({ x: -200, y: 100, zoom: 0.5 });
  });

  it('between is half-open', () => {
    expect(between(1000, 1000, 2000)).toBe(true);
    expect(between(2000, 1000, 2000)).toBe(false);
  });
});
