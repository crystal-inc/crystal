/**
 * Draw test for the PLAIN element placeholder ("kwadrat"). Drives the
 * `GeneratingOverlayRenderer` through its public surface — init with a minimal
 * fake context, push an `ai/generating/{id}` element marker, tick — and asserts
 * the BASE graphics recorded ONLY a flat rounded-rect fill: a `roundRect` + a
 * `fill`, and NO `stroke` / `poly` / `circle` (no border, no glyph, no dot field).
 * The fill colour is the theme ghost colour (dark theme → white wash).
 *
 * PixiJS is mocked with recording Graphics/Container so we can inspect the calls
 * without a GPU context.
 */
import { describe, it, expect, vi } from 'vitest';

interface Call {
  fn: string;
  args: unknown[];
}
interface RecordingGraphics {
  calls: Call[];
}

type Sink = { __recGfx?: RecordingGraphics[] };
function sinkArr(): RecordingGraphics[] {
  const g = globalThis as unknown as Sink;
  if (!g.__recGfx) g.__recGfx = [];
  return g.__recGfx;
}

vi.mock('pixi.js', () => {
  class Container {
    interactive = false;
    children: unknown[] = [];
    addChild(c: unknown): void {
      this.children.push(c);
    }
    destroy(): void {}
  }
  class Graphics {
    interactive = false;
    mask: unknown = null;
    calls: Call[] = [];
    constructor() {
      sinkArr().push(this);
    }
    clear(): this {
      this.calls.length = 0;
      return this;
    }
    rect(...a: unknown[]): this {
      this.calls.push({ fn: 'rect', args: a });
      return this;
    }
    roundRect(...a: unknown[]): this {
      this.calls.push({ fn: 'roundRect', args: a });
      return this;
    }
    circle(...a: unknown[]): this {
      this.calls.push({ fn: 'circle', args: a });
      return this;
    }
    poly(...a: unknown[]): this {
      this.calls.push({ fn: 'poly', args: a });
      return this;
    }
    fill(...a: unknown[]): this {
      this.calls.push({ fn: 'fill', args: a });
      return this;
    }
    stroke(...a: unknown[]): this {
      this.calls.push({ fn: 'stroke', args: a });
      return this;
    }
    destroy(): void {}
  }
  class FillGradient {
    constructor(_: unknown) {}
  }
  return { Container, Graphics, FillGradient };
});

import { GeneratingOverlayRenderer } from '../../src/rendering/GeneratingOverlayRenderer';
import { SKELETON_GHOST_COLOR_DARK } from '../../src/config';

/** Build a minimal fake EngineContext for the overlay renderer. Captures the
 *  keyed-presence subscriber so the test can push markers. */
function makeContext() {
  let keyedCb:
    | ((userId: string, key: string, value: unknown) => void)
    | null = null;
  const ctx = {
    layers: { ui: { addChild() {} } },
    presence: {
      subscribeKeyed(
        _pattern: string,
        cb: (userId: string, key: string, value: unknown) => void,
      ) {
        keyedCb = cb;
        return () => {};
      },
    },
    state: {
      getViewport: () => ({ x: 0, y: 0, scale: 1 }),
      getGraph: () => ({ getNode: () => undefined }),
      getTheme: () => ({ theme: 'dark' as const }),
    },
    requestRender() {},
    requestAnimation() {},
  };
  return {
    ctx: ctx as never,
    push: (key: string, value: unknown) => keyedCb?.('u', key, value),
  };
}

describe('GeneratingOverlayRenderer plain placeholder', () => {
  it('draws a flat rounded-box fill (no border, no glyph, no dots) for an element marker', () => {
    const created = sinkArr();
    created.length = 0;
    const r = new GeneratingOverlayRenderer();
    const { ctx, push } = makeContext();
    r.init(ctx);

    // No live node in the scene → renderer falls back to payload bounds.
    push('ai/generating/el1', {
      kind: 'element',
      id: 'el1',
      bounds: { x: 10, y: 20, width: 200, height: 120 },
      shape: 'box',
    });

    // Advance the clock past the appear fade so the placeholder is fully opaque.
    r.tick(500);

    // The renderer creates two Graphics: dots (behind) + base (front). The plain
    // box placeholder draws on the BASE graphics.
    const base = created[1]!;
    const fns = base.calls.map((c) => c.fn);

    // ONLY a rounded-rect fill — no border stroke, no glyph (poly/circle), no dots.
    expect(fns).toContain('roundRect');
    expect(fns).toContain('fill');
    expect(fns).not.toContain('stroke');
    expect(fns).not.toContain('poly');
    expect(fns).not.toContain('circle');

    // The fill is the theme ghost colour (dark theme → white wash).
    const fillCall = base.calls.find((c) => c.fn === 'fill');
    expect((fillCall!.args[0] as { color: number }).color).toBe(SKELETON_GHOST_COLOR_DARK);

    r.destroy();
  });
});
