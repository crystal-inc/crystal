// packages/renderer/__tests__/core/tick.test.ts
import { describe, it, expect } from 'vitest';
import { CanvasEngine } from '../../src/CanvasEngine';
import type { EnginePlugin } from '../../src/core/EnginePlugin';

/**
 * A fake plugin that records every tick(deltaMs) it receives. When given an
 * engine + `animate: true` it re-requests animation from the engine on every
 * tick — mirroring how a real animating plugin (shimmer, roaming cursor) keeps
 * the loop warm. Production plugins call `ctx.requestAnimation()` (which
 * delegates to the same engine method) from their init() context.
 */
class FakeTickPlugin implements EnginePlugin {
  readonly name = 'fake-tick';
  deltas: number[] = [];
  init(): void {}
  tick(deltaMs: number): void {
    this.deltas.push(deltaMs);
    if (this.animate) this.engine?.requestAnimation();
  }
  destroy(): void {}
  constructor(
    private engine?: CanvasEngine,
    private animate = false,
  ) {}
}

class PlainPlugin implements EnginePlugin {
  readonly name = 'plain';
  init(): void {}
  destroy(): void {}
}

describe('CanvasEngine tick(deltaMs) plugin hook', () => {
  it('dispatches tick to every registered plugin that defines it', () => {
    const engine = new CanvasEngine();
    const plugin = new FakeTickPlugin();
    engine.rendering.register(plugin);

    // Drive the tick dispatch directly (the rAF loop needs a real PixiJS app).
    engine.tickPlugins(16);

    expect(plugin.deltas).toEqual([16]);
  });

  it('does not throw for plugins without a tick method', () => {
    const engine = new CanvasEngine();
    engine.systems.register(new PlainPlugin());

    expect(() => engine.tickPlugins(16)).not.toThrow();
  });

  it('passes deltaMs to plugins across all three layers', () => {
    const engine = new CanvasEngine();
    const a = new FakeTickPlugin();
    const b = new FakeTickPlugin();
    const c = new FakeTickPlugin();
    engine.systems.register(a);
    engine.interactions.register(b as unknown as never);
    engine.rendering.register(c);

    engine.tickPlugins(8);

    expect(a.deltas).toEqual([8]);
    expect(b.deltas).toEqual([8]);
    expect(c.deltas).toEqual([8]);
  });

  it('passes 0 on the very first frame, then the elapsed delta', () => {
    const engine = new CanvasEngine();

    // computeFrameDelta is the seam renderFrame uses: first call returns 0,
    // subsequent calls return the elapsed time since the previous frame.
    expect(engine.computeFrameDelta(1000)).toBe(0);
    expect(engine.computeFrameDelta(1016)).toBe(16);
    expect(engine.computeFrameDelta(1040)).toBe(24);
  });

  it('keeps animating only while a plugin re-requests each frame', () => {
    const engine = new CanvasEngine();
    const animating = new FakeTickPlugin(engine, true);
    engine.rendering.register(animating);

    // No animation requested yet → loop would not schedule extra idle work.
    expect(engine.shouldKeepAnimating()).toBe(false);

    // A tick where the plugin requests animation → next frame must run.
    engine.tickPlugins(16);
    expect(engine.shouldKeepAnimating()).toBe(true);

    // The flag is consumed on read → idle frames stay cheap once nothing
    // re-requests. Reading it resets it for the next frame (no busy-spin).
    expect(engine.shouldKeepAnimating()).toBe(false);
  });

  it('idle frame stays cheap — no animation request when no plugin animates', () => {
    const engine = new CanvasEngine();
    const idle = new FakeTickPlugin(engine, false);
    engine.rendering.register(idle);

    engine.tickPlugins(16);
    expect(engine.shouldKeepAnimating()).toBe(false);
    expect(idle.deltas).toEqual([16]);
  });
});
