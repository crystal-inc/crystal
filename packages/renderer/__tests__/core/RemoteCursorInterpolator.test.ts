import { describe, it, expect } from 'vitest';
import { RemoteCursorInterpolator } from '../../src/core/RemoteCursorInterpolator';

describe('RemoteCursorInterpolator', () => {
  it('eases a target jump A→B monotonically and converges within epsilon', () => {
    const interp = new RemoteCursorInterpolator();
    // Seed at A, then jump the target to B.
    interp.setTargets(new Map([['u1', { x: 0, y: 0, color: 0xff0000ff, name: 'A' }]]));
    interp.tick(0); // first tick seeds `current = target` for a fresh user
    interp.setTargets(new Map([['u1', { x: 100, y: 0, color: 0xff0000ff, name: 'A' }]]));

    // Sample the eased X at increasing times — it must move monotonically toward B.
    let prevX = 0;
    let t = 0;
    const xs: number[] = [];
    for (let i = 0; i < 10; i++) {
      t += 16; // ~60fps frames
      const state = interp.tick(t);
      const x = state.get('u1')!.x;
      expect(x).toBeGreaterThanOrEqual(prevX); // monotone non-decreasing toward B
      expect(x).toBeLessThanOrEqual(100); // never overshoots B
      prevX = x;
      xs.push(x);
    }
    // It made real progress (didn't teleport, didn't stall).
    expect(xs[0]).toBeGreaterThan(0);
    expect(xs[0]).toBeLessThan(100);

    // After a few hundred ms of ticks it converges to B within epsilon and stops.
    for (let i = 0; i < 60; i++) {
      t += 16;
      interp.tick(t);
    }
    const settled = interp.tick(t + 16).get('u1')!;
    expect(settled.x).toBeCloseTo(100, 1);
    expect(settled.y).toBeCloseTo(0, 1);
    expect(interp.isAnimating()).toBe(false);
  });

  it('keeps isAnimating true while easing and false once settled', () => {
    const interp = new RemoteCursorInterpolator();
    interp.setTargets(new Map([['u1', { x: 0, y: 0, color: 0, name: 'A' }]]));
    interp.tick(0);
    expect(interp.isAnimating()).toBe(false); // a fresh seed snaps, nothing to ease

    interp.setTargets(new Map([['u1', { x: 50, y: 50, color: 0, name: 'A' }]]));
    expect(interp.isAnimating()).toBe(true); // a target jump means there's easing to do

    let t = 0;
    let guard = 0;
    while (interp.isAnimating() && guard < 1000) {
      t += 16;
      interp.tick(t);
      guard++;
    }
    expect(guard).toBeLessThan(1000); // it settled (didn't spin forever)
    expect(interp.isAnimating()).toBe(false);
  });

  it('a settled cursor (current ≈ target) stays put on subsequent ticks', () => {
    const interp = new RemoteCursorInterpolator();
    interp.setTargets(new Map([['u1', { x: 10, y: 20, color: 0, name: 'A' }]]));
    interp.tick(0);
    const a = interp.tick(16).get('u1')!;
    const b = interp.tick(32).get('u1')!;
    expect(a.x).toBe(10);
    expect(a.y).toBe(20);
    expect(b.x).toBe(10);
    expect(b.y).toBe(20);
    expect(interp.isAnimating()).toBe(false);
  });

  it('carries color + name through unchanged (only x/y ease)', () => {
    const interp = new RemoteCursorInterpolator();
    interp.setTargets(new Map([['u1', { x: 0, y: 0, color: 0x0d99ffff, name: 'Ann' }]]));
    interp.tick(0);
    interp.setTargets(new Map([['u1', { x: 80, y: 0, color: 0x0d99ffff, name: 'Ann' }]]));
    const s = interp.tick(16).get('u1')!;
    expect(s.color).toBe(0x0d99ffff);
    expect(s.name).toBe('Ann');
  });

  it('eases multiple users independently', () => {
    const interp = new RemoteCursorInterpolator();
    interp.setTargets(
      new Map([
        ['u1', { x: 0, y: 0, color: 0, name: 'A' }],
        ['u2', { x: 0, y: 0, color: 0, name: 'B' }],
      ]),
    );
    interp.tick(0);
    interp.setTargets(
      new Map([
        ['u1', { x: 100, y: 0, color: 0, name: 'A' }],
        ['u2', { x: 0, y: 200, color: 0, name: 'B' }],
      ]),
    );
    const s = interp.tick(16);
    const u1 = s.get('u1')!;
    const u2 = s.get('u2')!;
    expect(u1.x).toBeGreaterThan(0);
    expect(u1.y).toBe(0);
    expect(u2.x).toBe(0);
    expect(u2.y).toBeGreaterThan(0);
  });

  it('drops a user that disappears from the target set', () => {
    const interp = new RemoteCursorInterpolator();
    interp.setTargets(
      new Map([
        ['u1', { x: 0, y: 0, color: 0, name: 'A' }],
        ['u2', { x: 0, y: 0, color: 0, name: 'B' }],
      ]),
    );
    interp.tick(0);
    interp.setTargets(new Map([['u1', { x: 0, y: 0, color: 0, name: 'A' }]]));
    const s = interp.tick(16);
    expect(s.has('u1')).toBe(true);
    expect(s.has('u2')).toBe(false);
  });

  it('a fresh user appearing mid-session snaps to its first target (no ease from origin)', () => {
    const interp = new RemoteCursorInterpolator();
    interp.setTargets(new Map([['u1', { x: 0, y: 0, color: 0, name: 'A' }]]));
    interp.tick(0);
    // u2 joins at (300, 300) — it must START there, not glide in from (0,0).
    interp.setTargets(
      new Map([
        ['u1', { x: 0, y: 0, color: 0, name: 'A' }],
        ['u2', { x: 300, y: 300, color: 0, name: 'B' }],
      ]),
    );
    const s = interp.tick(16);
    expect(s.get('u2')!.x).toBe(300);
    expect(s.get('u2')!.y).toBe(300);
  });
});
