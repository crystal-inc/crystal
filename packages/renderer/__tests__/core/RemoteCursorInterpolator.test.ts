import { describe, it, expect } from 'vitest';
import { RemoteCursorInterpolator } from '../../src/core/RemoteCursorInterpolator';

describe('RemoteCursorInterpolator', () => {
  it('eases each peer on its own axes, keeps metadata and stops exactly at the targets', () => {
    const interpolate = new RemoteCursorInterpolator();
    const ann = { x: 0, y: 0, color: 0x0d99ffff, name: 'Ann' };
    const bo = { x: 0, y: 0, color: 0xff0000ff, name: 'Bo' };
    const diagonal = { x: 0, y: 0, color: 0, name: 'C' };
    interpolate.setTargets(
      new Map([
        ['u1', ann],
        ['u2', bo],
        ['u3', diagonal],
      ]),
    );
    interpolate.tick(0);
    expect(interpolate.isAnimating()).toBe(false);

    interpolate.setTargets(
      new Map([
        ['u1', { ...ann, x: 100 }],
        ['u2', { ...bo, y: 200 }],
        ['u3', { ...diagonal, x: 50, y: 50 }],
      ]),
    );
    expect(interpolate.isAnimating()).toBe(true);
    let previousX = 0;
    let previousY = 0;
    for (let frame = 1; frame <= 10; frame++) {
      const cursors = interpolate.tick(frame * 16);
      expect(interpolate.isAnimating()).toBe(true);
      const horizontal = cursors.get('u1')!;
      const vertical = cursors.get('u2')!;
      expect(horizontal.x).toBeGreaterThanOrEqual(previousX);
      expect(horizontal.x).toBeLessThanOrEqual(100);
      expect(horizontal.y).toBe(0);
      expect(vertical.y).toBeGreaterThanOrEqual(previousY);
      expect(vertical.y).toBeLessThanOrEqual(200);
      expect(vertical.x).toBe(0);
      if (frame === 1) {
        expect(horizontal.x).toBeGreaterThan(0);
        expect(horizontal.x).toBeLessThan(100);
        expect(vertical.y).toBeGreaterThan(0);
        expect(vertical.y).toBeLessThan(200);
        expect(cursors.get('u3')!.x).toBeGreaterThan(0);
        expect(cursors.get('u3')!.y).toBeGreaterThan(0);
        expect(horizontal.color).toBe(ann.color);
        expect(horizontal.name).toBe(ann.name);
      }
      previousX = horizontal.x;
      previousY = vertical.y;
    }

    for (let frame = 11; frame <= 70; frame++) {
      interpolate.tick(frame * 16);
    }
    const settled = interpolate.tick(71 * 16);
    expect(interpolate.isAnimating()).toBe(false);
    expect(settled.get('u1')).toEqual({ ...ann, x: 100 });
    expect(settled.get('u2')).toEqual({ ...bo, y: 200 });
    expect(settled.get('u3')).toEqual({ ...diagonal, x: 50, y: 50 });
    expect(interpolate.tick(72 * 16)).toEqual(settled);
  });

  it('keeps a still peer at its original position, snaps newcomers and drops departed peers', () => {
    const interpolate = new RemoteCursorInterpolator();
    const still = { x: 10, y: 20, color: 0, name: 'A' };
    const joining = { x: 300, y: 300, color: 0, name: 'B' };
    interpolate.setTargets(new Map([['u1', still]]));
    interpolate.tick(0);
    expect(interpolate.tick(16).get('u1')).toEqual(still);
    expect(interpolate.tick(32).get('u1')).toEqual(still);
    expect(interpolate.isAnimating()).toBe(false);

    interpolate.setTargets(
      new Map([
        ['u1', still],
        ['u2', joining],
      ]),
    );
    const withNewPeer = interpolate.tick(48);
    expect(withNewPeer.get('u1')).toEqual(still);
    expect(withNewPeer.get('u2')).toEqual(joining);

    interpolate.setTargets(new Map([['u1', still]]));
    expect(interpolate.tick(64)).toEqual(new Map([['u1', still]]));
  });
});
