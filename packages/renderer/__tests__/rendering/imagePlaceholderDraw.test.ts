/**
 * Draw test for the Stitch-style IMAGE placeholder shape. Drives the
 * `GeneratingOverlayRenderer` through its public surface — init with a minimal
 * fake context, push an `ai/generating/{id}` element marker with `shape: 'image'`,
 * tick — and asserts the BASE graphics recorded the placeholder's geometry: a
 * rounded-rect fill + a pink-border stroke + the "image" glyph (mountain `poly`
 * + sun `circle`). NO dot field (`circle`s come only from the sun glyph).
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
import { AI_PINK } from '../../src/config';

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

describe('GeneratingOverlayRenderer image placeholder', () => {
  it('draws a pink-bordered box + mountain/sun glyph for an image marker', () => {
    const created = sinkArr();
    created.length = 0;
    const r = new GeneratingOverlayRenderer();
    const { ctx, push } = makeContext();
    r.init(ctx);

    // No live node in the scene → renderer falls back to payload bounds.
    push('ai/generating/img1', {
      kind: 'element',
      id: 'img1',
      bounds: { x: 10, y: 20, width: 200, height: 120 },
      shape: 'image',
    });

    // Advance the clock past the appear fade so the placeholder is fully opaque.
    r.tick(500);

    // The renderer creates two Graphics: dots (behind) + base (front). The image
    // placeholder draws on the BASE graphics.
    const base = created[1]!;
    const fns = base.calls.map((c) => c.fn);

    // Box fill + border stroke.
    expect(fns).toContain('roundRect');
    expect(fns).toContain('fill');
    expect(fns).toContain('stroke');

    // Glyph: mountain triangle (poly) + sun (circle).
    expect(fns).toContain('poly');
    expect(fns).toContain('circle');

    // The border stroke is AI_PINK.
    const strokeCall = base.calls.find((c) => c.fn === 'stroke');
    expect((strokeCall!.args[0] as { color: number }).color).toBe(AI_PINK);

    r.destroy();
  });
});
