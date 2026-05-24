import { describe, it, expect } from 'vitest';
import { tweenTo } from '../../src/rendering/aiCursorTween';
import { AI_CURSOR_SNAP_DISTANCE_PX, AI_CURSOR_TWEEN_HALF_LIFE_MS } from '../../src/config';

describe('tweenTo', () => {
  it('moves toward the target without overshooting', () => {
    const current = { x: 0, y: 0 };
    const target = { x: 100, y: 0 };
    const { point } = tweenTo(current, target, 16);
    expect(point.x).toBeGreaterThan(0);
    expect(point.x).toBeLessThan(100); // never past the target
    expect(point.y).toBe(0);
  });

  it('halves the remaining distance over one half-life', () => {
    const current = { x: 0, y: 0 };
    const target = { x: 100, y: 0 };
    const { point } = tweenTo(current, target, AI_CURSOR_TWEEN_HALF_LIFE_MS);
    // After exactly one half-life the cursor covers ~half the distance.
    expect(point.x).toBeCloseTo(50, 1);
  });

  it('is frame-rate independent: one long frame ≈ two half-frames', () => {
    const start = { x: 0, y: 0 };
    const target = { x: 100, y: 0 };
    const oneStep = tweenTo(start, target, 32).point;
    const half = tweenTo(start, target, 16).point;
    const twoSteps = tweenTo(half, target, 16).point;
    expect(twoSteps.x).toBeCloseTo(oneStep.x, 6);
  });

  it('snaps exactly to the target and reports arrival when within the snap radius', () => {
    const current = { x: 100 - AI_CURSOR_SNAP_DISTANCE_PX / 2, y: 0 };
    const target = { x: 100, y: 0 };
    const { point, arrived } = tweenTo(current, target, 16);
    expect(point).toEqual(target);
    expect(arrived).toBe(true);
  });

  it('reports arrival once a step lands inside the snap radius', () => {
    // Start very close so a single eased step overshoots into the snap radius.
    const current = { x: 99.9, y: 0 };
    const target = { x: 100, y: 0 };
    const { point, arrived } = tweenTo(current, target, 1000);
    expect(arrived).toBe(true);
    expect(point).toEqual(target);
  });

  it('does not move when dt <= 0 (first frame / paused clock)', () => {
    const current = { x: 10, y: 20 };
    const target = { x: 200, y: 300 };
    expect(tweenTo(current, target, 0).point).toEqual(current);
    expect(tweenTo(current, target, -5).point).toEqual(current);
    expect(tweenTo(current, target, 0).arrived).toBe(false);
  });

  it('eases on both axes simultaneously', () => {
    const current = { x: 0, y: 0 };
    const target = { x: 100, y: 200 };
    const { point } = tweenTo(current, target, AI_CURSOR_TWEEN_HALF_LIFE_MS);
    expect(point.x).toBeCloseTo(50, 1);
    expect(point.y).toBeCloseTo(100, 1);
  });

  it('converges to the target over many frames and never passes it', () => {
    let p = { x: 0, y: 0 };
    const target = { x: 250, y: -130 };
    for (let i = 0; i < 200; i++) {
      const r = tweenTo(p, target, 16);
      p = r.point;
      // Never overshoot on either axis (target is +x, -y from origin).
      expect(p.x).toBeLessThanOrEqual(target.x + 1e-9);
      expect(p.y).toBeGreaterThanOrEqual(target.y - 1e-9);
      if (r.arrived) break;
    }
    expect(Math.hypot(target.x - p.x, target.y - p.y)).toBeLessThanOrEqual(AI_CURSOR_SNAP_DISTANCE_PX);
  });
});
