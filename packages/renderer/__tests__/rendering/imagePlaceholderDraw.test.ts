/**
 * Draw test for the Stitch IMAGE placeholder. Drives the
 * `GeneratingOverlayRenderer` through its public surface — init with a minimal
 * fake context, push an `ai/generating/{id}` element marker, tick — and asserts:
 *
 *  - an `image`-shape element marker draws the image-icon: a `roundRect` + a
 *    `fill` (faint box), a `roundRect` + `stroke` (the thin AI_PINK border), and
 *    the glyph (`poly` mountain + `circle` sun) in AI_PINK.
 *  - a FRAME marker draws the animated comet border (the same one element
 *    `border` markers get) around the frame's bounds.
 *  - a non-image element marker (e.g. `box`) draws NOTHING (text / buttons /
 *    containers get no placeholder).
 *
 * PixiJS is mocked with a recording Graphics/Container so we can inspect the
 * calls without a GPU context.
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
    moveTo(...a: unknown[]): this {
      this.calls.push({ fn: 'moveTo', args: a });
      return this;
    }
    lineTo(...a: unknown[]): this {
      this.calls.push({ fn: 'lineTo', args: a });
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
  return { Container, Graphics };
});

import { GeneratingOverlayRenderer } from '../../src/rendering/GeneratingOverlayRenderer';
import {
  SKELETON_IMAGE_BORDER_COLOR,
  SKELETON_IMAGE_GLYPH_COLOR,
  GENERATING_PLAIN_BORDER_COLOR,
} from '../../src/config';

/** Build a minimal fake EngineContext for the overlay renderer. Captures the
 *  keyed-presence subscriber so the test can push markers. */
function makeContext() {
  let keyedCb: ((userId: string, key: string, value: unknown) => void) | null = null;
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

/** The base Graphics the placeholders draw into (created second after the root). */
function baseGraphics(created: RecordingGraphics[]): RecordingGraphics {
  return created[0]!;
}

describe('GeneratingOverlayRenderer image placeholder', () => {
  it('draws the image-icon (box + pink border + mountain/sun glyph) for an image marker', () => {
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

    // Advance past the appear fade so the placeholder is fully opaque.
    r.tick(500);

    const base = baseGraphics(created);
    const fns = base.calls.map((c) => c.fn);

    // Box fill (roundRect + fill), thin pink border (roundRect + stroke), and the
    // image glyph: a mountain (poly) + a sun (circle).
    expect(fns).toContain('roundRect');
    expect(fns).toContain('fill');
    expect(fns).toContain('stroke');
    expect(fns).toContain('poly');
    expect(fns).toContain('circle');

    // The border is AI_PINK.
    const strokeCall = base.calls.find((c) => c.fn === 'stroke');
    expect((strokeCall!.args[0] as { color: number }).color).toBe(SKELETON_IMAGE_BORDER_COLOR);

    // The glyph (mountain fill right after the poly) is AI_PINK.
    const polyIdx = base.calls.findIndex((c) => c.fn === 'poly');
    const glyphFill = base.calls[polyIdx + 1];
    expect(glyphFill!.fn).toBe('fill');
    expect((glyphFill!.args[0] as { color: number }).color).toBe(SKELETON_IMAGE_GLYPH_COLOR);

    r.destroy();
  });

  it('draws the animated comet border (stroke ops) for a frame marker', () => {
    const created = sinkArr();
    created.length = 0;
    const r = new GeneratingOverlayRenderer();
    const { ctx, push } = makeContext();
    r.init(ctx);

    push('ai/generating/frame1', {
      kind: 'frame',
      id: 'frame1',
      bounds: { x: 0, y: 0, width: 400, height: 800 },
    });

    r.tick(500);

    const base = baseGraphics(created);
    // Re-enabled: the AI-generating frame draws the comet border — short
    // moveTo/lineTo/stroke perimeter segments. The streak only paints SOME
    // segments, but at least one stroke must land.
    const fns = base.calls.map((c) => c.fn);
    expect(fns).toContain('stroke');
    // It's a border (no fill behind the frame): the streak strokes lines.
    expect(fns).toContain('lineTo');

    r.destroy();
  });

  it('draws a STATIC plain pink outline (roundRect + stroke) for a plainBorder marker', () => {
    const created = sinkArr();
    created.length = 0;
    const r = new GeneratingOverlayRenderer();
    const { ctx, push } = makeContext();
    r.init(ctx);

    push('ai/generating/child1', {
      kind: 'element',
      id: 'child1',
      bounds: { x: 10, y: 20, width: 200, height: 120 },
      shape: 'plainBorder',
    });

    r.tick(500);

    const base = baseGraphics(created);
    const fns = base.calls.map((c) => c.fn);

    // A plain rounded outline: a roundRect + a single stroke. No per-segment streak
    // (the animated border draws one moveTo/lineTo/stroke per lit segment — here a
    // single stroke covers the whole outline), no fill (unfilled marker).
    expect(fns).toContain('roundRect');
    const strokes = base.calls.filter((c) => c.fn === 'stroke');
    expect(strokes).toHaveLength(1);
    expect((strokes[0]!.args[0] as { color: number }).color).toBe(GENERATING_PLAIN_BORDER_COLOR);

    // STATIC: advancing the clock does not change the drawn calls (no animation /
    // travelling streak — the outline is identical frame to frame).
    const before = base.calls.map((c) => c.fn).join(',');
    r.tick(1234);
    const after = base.calls.map((c) => c.fn).join(',');
    expect(after).toBe(before);

    r.destroy();
  });

  it('draws a #FAFAFA fill behind the plain outline when the marker is filled', () => {
    const created = sinkArr();
    created.length = 0;
    const r = new GeneratingOverlayRenderer();
    const { ctx, push } = makeContext();
    r.init(ctx);

    push('ai/generating/child2', {
      kind: 'element',
      id: 'child2',
      bounds: { x: 10, y: 20, width: 200, height: 120 },
      shape: 'plainBorder',
      filled: true,
    });

    r.tick(500);

    const base = baseGraphics(created);
    const fns = base.calls.map((c) => c.fn);
    // Filled: a roundRect + fill (the grey panel) then a roundRect + stroke (outline).
    expect(fns.filter((f) => f === 'fill')).toHaveLength(1);
    expect(fns.filter((f) => f === 'stroke')).toHaveLength(1);

    r.destroy();
  });

  it('draws NOTHING for a non-image element marker (text / button / container)', () => {
    const created = sinkArr();
    created.length = 0;
    const r = new GeneratingOverlayRenderer();
    const { ctx, push } = makeContext();
    r.init(ctx);

    push('ai/generating/txt1', {
      kind: 'element',
      id: 'txt1',
      bounds: { x: 10, y: 20, width: 200, height: 40 },
      shape: 'box',
    });

    r.tick(500);

    const base = baseGraphics(created);
    expect(base.calls).toHaveLength(0);

    r.destroy();
  });
});
