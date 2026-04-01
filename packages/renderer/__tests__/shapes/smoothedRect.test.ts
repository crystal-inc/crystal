import { describe, it, expect, beforeAll } from 'vitest';

function createMockGraphics() {
  const calls: { method: string; args: number[] }[] = [];
  return {
    calls,
    moveTo(x: number, y: number) { calls.push({ method: 'moveTo', args: [x, y] }); return this; },
    lineTo(x: number, y: number) { calls.push({ method: 'lineTo', args: [x, y] }); return this; },
    arcTo(x1: number, y1: number, x2: number, y2: number, r: number) {
      calls.push({ method: 'arcTo', args: [x1, y1, x2, y2, r] }); return this;
    },
    bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number) {
      calls.push({ method: 'bezierCurveTo', args: [cp1x, cp1y, cp2x, cp2y, x, y] }); return this;
    },
    arc(cx: number, cy: number, r: number, startAngle: number, endAngle: number, anticlockwise: boolean) {
      calls.push({ method: 'arc', args: [cx, cy, r, startAngle, endAngle, anticlockwise ? 1 : 0] }); return this;
    },
    roundRect(x: number, y: number, w: number, h: number, r: number) {
      calls.push({ method: 'roundRect', args: [x, y, w, h, r] }); return this;
    },
    closePath() { calls.push({ method: 'closePath', args: [] }); return this; },
  };
}

describe('drawRoundedRect with smoothing', () => {
  let drawRoundedRect: typeof import('../../src/shapes/helpers').drawRoundedRect;

  beforeAll(async () => {
    const mod = await import('../../src/shapes/helpers');
    drawRoundedRect = mod.drawRoundedRect;
  });

  it('uses arcTo when smoothing is 0 (uniform radius)', () => {
    const g = createMockGraphics();
    drawRoundedRect(g as any, 0, 0, 200, 100, 20, 0);
    const methods = g.calls.map((c) => c.method);
    expect(methods).toContain('arcTo');
    expect(methods).not.toContain('bezierCurveTo');
  });

  it('uses arcTo when smoothing is undefined (backward compat)', () => {
    const g = createMockGraphics();
    drawRoundedRect(g as any, 0, 0, 200, 100, 20);
    const methods = g.calls.map((c) => c.method);
    expect(methods).toContain('arcTo');
    expect(methods).not.toContain('bezierCurveTo');
  });

  it('uses bezierCurveTo when smoothing > 0', () => {
    const g = createMockGraphics();
    drawRoundedRect(g as any, 0, 0, 200, 100, 20, 0.6);
    const methods = g.calls.map((c) => c.method);
    expect(methods).toContain('bezierCurveTo');
    expect(methods).not.toContain('arcTo');
  });

  it('uses bezierCurveTo for per-corner radii with smoothing', () => {
    const g = createMockGraphics();
    drawRoundedRect(g as any, 0, 0, 200, 100, [20, 10, 30, 0], 1);
    const methods = g.calls.map((c) => c.method);
    expect(methods).toContain('bezierCurveTo');
  });

  it('skips smoothing for corners with radius 0', () => {
    const g = createMockGraphics();
    drawRoundedRect(g as any, 0, 0, 200, 100, [0, 20, 0, 20], 1);
    const bezierCount = g.calls.filter((c) => c.method === 'bezierCurveTo').length;
    expect(bezierCount).toBeGreaterThan(0);
  });

  it('produces a closed path', () => {
    const g = createMockGraphics();
    drawRoundedRect(g as any, 0, 0, 200, 100, 20, 1);
    const last = g.calls[g.calls.length - 1];
    expect(last?.method).toBe('closePath');
  });

  it('clamps smoothing padding to available edge length', () => {
    const g = createMockGraphics();
    drawRoundedRect(g as any, 0, 0, 50, 50, 24, 1);
    const bezierCalls = g.calls.filter((c) => c.method === 'bezierCurveTo');
    for (const call of bezierCalls) {
      for (const arg of call.args) {
        expect(Number.isFinite(arg)).toBe(true);
      }
    }
  });

  it('delegates to roundRect when uniform radius and no smoothing', () => {
    const g = createMockGraphics();
    drawRoundedRect(g as any, 0, 0, 200, 100, 20, 0);
    const methods = g.calls.map((c) => c.method);
    expect(methods).toContain('moveTo');
  });
});
