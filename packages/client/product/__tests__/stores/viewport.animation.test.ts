import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

describe('useViewportStore — animation', () => {
  let now = 0;
  let rafCallbacks: Array<{ id: number; fn: FrameRequestCallback }> = [];
  let rafCounter = 0;

  beforeEach(() => {
    now = 0;
    rafCallbacks = [];
    rafCounter = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
      const id = ++rafCounter;
      rafCallbacks.push({ id, fn });
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      rafCallbacks = rafCallbacks.filter((c) => c.id !== id);
    });
    useViewportStore.getState().resetViewport();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function tick(deltaMs: number) {
    now += deltaMs;
    const pending = rafCallbacks;
    rafCallbacks = [];
    for (const { fn } of pending) fn(now);
  }

  it('animateTo lands on target after duration', () => {
    const startScale = useViewportStore.getState().scale; // DEFAULT_VIEWPORT (1.25)
    useViewportStore.getState().animateTo({ x: 100, y: 200, scale: 2 }, 200);
    // First scheduled frame fires with p = 0 → still at start.
    tick(0);
    expect(useViewportStore.getState().scale).toBe(startScale);
    // Mid: progress somewhere between start and target.
    tick(100);
    const mid = useViewportStore.getState();
    expect(mid.scale).toBeGreaterThan(startScale);
    expect(mid.scale).toBeLessThan(2);
    // End: exactly on target, no further frames scheduled.
    tick(100);
    const end = useViewportStore.getState();
    expect(end.x).toBe(100);
    expect(end.y).toBe(200);
    expect(end.scale).toBe(2);
    expect(rafCallbacks.length).toBe(0);
  });

  it.each([
    ['a frame queued before a long main-thread task', 346],
    ['an animation started during the same frame', 984],
  ])('keeps camera interpolation bounded for %s', (_scenario, timestamp) => {
    const from = { x: 60, y: -40, scale: 1.25 };
    const target = { x: -200, y: 400, scale: 0.06 };
    useViewportStore.getState().setViewport(from);
    now = 1000;
    useViewportStore.getState().animateTo(target, 200);

    // RAF callbacks share their frame timestamp. It can precede an animation
    // started later in that frame, especially after expensive synchronous work.
    const pending = rafCallbacks;
    rafCallbacks = [];
    for (const { fn } of pending) fn(timestamp);
    expect(useViewportStore.getState()).toMatchObject(from);

    for (const timestamp of [1000, 1016, 1100, 1199, 1200]) {
      tick(timestamp - now);
      const camera = useViewportStore.getState();
      for (const key of ['x', 'y', 'scale'] as const) {
        expect(camera[key]).toBeGreaterThanOrEqual(
          Math.min(from[key], target[key]),
        );
        expect(camera[key]).toBeLessThanOrEqual(
          Math.max(from[key], target[key]),
        );
      }
    }
    expect(useViewportStore.getState().x).toBe(target.x);
    expect(useViewportStore.getState().y).toBe(target.y);
    expect(useViewportStore.getState().scale).toBeCloseTo(target.scale);
    expect(rafCallbacks).toEqual([]);
  });

  it('setViewport cancels in-flight animation', () => {
    useViewportStore.getState().animateTo({ x: 1000, y: 1000, scale: 5 }, 200);
    tick(0); // schedule first real tick
    tick(50); // partway
    useViewportStore.getState().setViewport({ x: 7, y: 8, scale: 1 });
    // The animation must NOT continue further; pending callbacks cleared.
    expect(rafCallbacks.length).toBe(0);
    // Subsequent tick is a no-op.
    tick(150);
    const s = useViewportStore.getState();
    expect(s.x).toBe(7);
    expect(s.y).toBe(8);
    expect(s.scale).toBe(1);
  });

  it('successive animateTo calls cancel and restart', () => {
    useViewportStore.getState().animateTo({ x: 100, y: 100, scale: 2 }, 200);
    tick(0);
    tick(50);
    useViewportStore.getState().animateTo({ x: -50, y: -50, scale: 0.5 }, 200);
    // Old animation cancelled — start over
    tick(0);
    tick(200);
    const s = useViewportStore.getState();
    expect(s.x).toBe(-50);
    expect(s.y).toBe(-50);
    expect(s.scale).toBe(0.5);
  });

  it('cancelAnimation stops an in-flight animation without changing state', () => {
    useViewportStore.getState().animateTo({ x: 500, y: 500, scale: 3 }, 200);
    tick(0);
    tick(100);
    const snap = { ...useViewportStore.getState() };
    useViewportStore.getState().cancelAnimation();
    expect(rafCallbacks.length).toBe(0);
    const after = useViewportStore.getState();
    expect(after.x).toBe(snap.x);
    expect(after.y).toBe(snap.y);
    expect(after.scale).toBe(snap.scale);
  });
});
