import { describe, it, expect, vi } from 'vitest';

vi.mock('pixi.js', () => {
  class Container {
    interactive = false;
    mask: unknown = null;
    filters: unknown[] = [];
    children: unknown[] = [];
    addChild(c: unknown): void { this.children.push(c); }
    destroy(): void {}
  }
  class Graphics {
    interactive = false;
    mask: unknown = null;
    // Record draw ops so tests can assert a marker reached the draw path.
    ops: string[] = [];
    clear(): this { this.ops.push('clear'); return this; }
    rect(): this { this.ops.push('rect'); return this; }
    roundRect(): this { this.ops.push('roundRect'); return this; }
    circle(): this { this.ops.push('circle'); return this; }
    poly(): this { this.ops.push('poly'); return this; }
    moveTo(): this { this.ops.push('moveTo'); return this; }
    lineTo(): this { this.ops.push('lineTo'); return this; }
    fill(): this { this.ops.push('fill'); return this; }
    stroke(): this { this.ops.push('stroke'); return this; }
    destroy(): void {}
  }
  class FillGradient {
    constructor(_opts: unknown) {}
  }
  return { Container, Graphics, FillGradient };
});

import { GeneratingOverlayRenderer, parseGeneratingMarker } from '../../src/rendering/GeneratingOverlayRenderer';

describe('parseGeneratingMarker — ghost', () => {
  it('parses a ghost element marker with active flag', () => {
    const m = parseGeneratingMarker({ kind: 'element', id: 'n1', shape: 'ghost', active: true });
    expect(m).toEqual({ kind: 'element', id: 'n1', shape: 'ghost', active: true, filled: false });
  });
  it('defaults active to false for a ghost marker', () => {
    const m = parseGeneratingMarker({ kind: 'element', id: 'n1', shape: 'ghost' });
    expect(m).toMatchObject({ kind: 'element', id: 'n1', shape: 'ghost', active: false });
  });
  it('still parses legacy shapes (back-compat)', () => {
    expect(parseGeneratingMarker({ kind: 'element', id: 'n1', shape: 'image' })).toMatchObject({ shape: 'image' });
    expect(parseGeneratingMarker({ kind: 'element', id: 'n1', shape: 'plainBorder' })).toMatchObject({ shape: 'plainBorder' });
  });
  it('returns null for malformed values', () => {
    expect(parseGeneratingMarker(null)).toBeNull();
    expect(parseGeneratingMarker({ kind: 'element' })).toBeNull(); // no id
  });
});

/**
 * Frame markers now draw the SAME animated comet border element markers do
 * (`{ kind: 'element', shape: 'border' }`). Previously `drawMarker` early-
 * returned on `kind: 'frame'` (Stitch-style "no frame chrome"); we re-enabled it
 * for the render-agent's generation theatre.
 *
 * These tests drive the private `drawMarker` dispatch with a recording Graphics
 * mock + a stub context whose graph is empty (so bounds resolve from the marker's
 * payload `bounds`). A frame marker must now reach the border draw path and emit
 * stroke ops; the previous behaviour emitted nothing.
 */
describe('GeneratingOverlayRenderer — frame comet border', () => {
  const BOUNDS = { x: 0, y: 0, width: 200, height: 120 };

  function makeRenderer(): { renderer: GeneratingOverlayRenderer; ctx: unknown } {
    const renderer = new GeneratingOverlayRenderer();
    const ctx = {
      state: {
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
        // Empty graph → getNode returns undefined, so bounds fall back to payload.
        getGraph: () => ({ getNode: () => undefined }),
        getTheme: () => ({ theme: 'light' as const }),
      },
    };
    // `context` is a protected field set via init(); assign the stub directly.
    (renderer as unknown as { context: unknown }).context = ctx;
    return { renderer, ctx };
  }

  /** A recording Graphics stub: every draw method appends its name to `ops`. */
  function recordingGraphics(): { ops: string[] } {
    const ops: string[] = [];
    const rec = (name: string) => () => { ops.push(name); return g; };
    const g = {
      ops,
      clear: rec('clear'),
      rect: rec('rect'),
      roundRect: rec('roundRect'),
      circle: rec('circle'),
      poly: rec('poly'),
      moveTo: rec('moveTo'),
      lineTo: rec('lineTo'),
      fill: rec('fill'),
      stroke: rec('stroke'),
    };
    return g;
  }

  function drawMarker(renderer: GeneratingOverlayRenderer, marker: unknown): string[] {
    const g = recordingGraphics();
    (renderer as unknown as {
      drawMarker: (g: unknown, m: unknown, fade: number, t: number) => void;
    }).drawMarker(g, marker, 1, 0.5);
    return g.ops;
  }

  it('draws stroke ops for a frame marker (comet border re-enabled)', () => {
    const { renderer } = makeRenderer();
    const ops = drawMarker(renderer, { kind: 'frame', id: 'f1', bounds: BOUNDS });
    expect(ops).toContain('stroke');
  });

  it('emits the same border ops for a frame as for an element border marker', () => {
    const { renderer } = makeRenderer();
    const frameOps = drawMarker(renderer, { kind: 'frame', id: 'f1', bounds: BOUNDS });
    const elementOps = drawMarker(renderer, {
      kind: 'element',
      id: 'e1',
      shape: 'border',
      bounds: BOUNDS,
      filled: false,
    });
    expect(frameOps).toEqual(elementOps);
  });
});
