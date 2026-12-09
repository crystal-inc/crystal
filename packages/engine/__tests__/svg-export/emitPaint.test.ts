import { uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import { type Fill, type Stroke } from '@repo/paint';
import { fillToAttrs, strokeToAttrs } from '../../src/svg-export/emitPaint';
import { makeCtx } from './_ctx';

function solidFill(color: {
  r: number;
  g: number;
  b: number;
  a: number;
}): Fill {
  return { paint: { type: 'solid', color }, opacity: 1, visible: true };
}

describe('fillToAttrs — solid', () => {
  it('emits a hex fill and folds alpha × opacity into fill-opacity', () => {
    const ctx = makeCtx();
    const attrs = fillToAttrs(
      {
        paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 0.8 } },
        opacity: 0.5,
        visible: true,
      },
      ctx,
    );
    expect(attrs).toContain('fill="#ff0000"');
    expect(attrs).toContain('fill-opacity="0.4"'); // 0.8 * 0.5
  });

  it('returns null for a hidden fill', () => {
    expect(
      fillToAttrs(
        { ...solidFill({ r: 0, g: 0, b: 0, a: 1 }), visible: false },
        makeCtx(),
      ),
    ).toBeNull();
  });
});

describe('fillToAttrs — gradients', () => {
  it('emits a <linearGradient> def and a url() ref with the stops', () => {
    const ctx = makeCtx();
    const attrs = fillToAttrs(
      {
        paint: {
          type: 'linear-gradient',
          angle: 90,
          stops: [
            { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
            { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
          ],
        },
        opacity: 1,
        visible: true,
      },
      ctx,
    );
    expect(attrs).toContain('fill="url(#grad0)"');
    const defs = ctx.defs.join('');
    expect(defs).toContain('<linearGradient id="grad0"');
    expect(defs).toContain('stop-color="#ff0000"');
    expect(defs).toContain('stop-color="#0000ff"');
    expect(defs).toContain('offset="0"');
    expect(defs).toContain('offset="1"');
  });

  it('emits a <radialGradient> def for a radial fill', () => {
    const ctx = makeCtx();
    fillToAttrs(
      {
        paint: {
          type: 'radial-gradient',
          center: { x: 0.5, y: 0.5 },
          radius: { x: 0.5, y: 0.5 },
          stops: [
            { id: 'stop-0', position: 0, color: { r: 1, g: 1, b: 1, a: 1 } },
            { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 0, a: 1 } },
          ],
        },
        opacity: 1,
        visible: true,
      },
      ctx,
    );
    expect(ctx.defs.join('')).toContain('<radialGradient id="grad0"');
  });

  it('DROPS an angular gradient fill (no solid substitute) + reports angular-gradient-flattened (never-silent)', () => {
    const ctx = makeCtx();
    const attrs = fillToAttrs(
      {
        paint: {
          type: 'angular-gradient',
          center: { x: 0.5, y: 0.5 },
          angle: 0,
          stops: [
            { id: 'stop-0', position: 0, color: { r: 1, g: 0, b: 0, a: 1 } },
            { id: 'stop-1', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
          ],
        },
        opacity: 1,
        visible: true,
      },
      ctx,
    );
    // The paint is dropped, not flattened to a representative solid.
    expect(attrs).toBeNull();
    expect(
      ctx.degradations.some((d) => d.code === 'angular-gradient-flattened'),
    ).toBe(true);
  });
});

describe('strokeToAttrs', () => {
  it('emits stroke + stroke-width for a center stroke', () => {
    const ctx = makeCtx();
    const stroke: Stroke = {
      paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
      weight: uniformValue(2),
      opacity: 1,
      position: 'center',
      visible: true,
    };
    const attrs = strokeToAttrs(stroke, ctx);
    expect(attrs).toContain('stroke="#000000"');
    expect(attrs).toContain('stroke-width="2"');
    expect(ctx.degradations).toHaveLength(0);
  });

  it('draws an inside stroke as a centered stroke AND records an approximated stroke-alignment degradation (never-silent)', () => {
    const ctx = makeCtx();
    const attrs = strokeToAttrs(
      {
        paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
        weight: uniformValue(1),
        opacity: 1,
        position: 'inside',
        visible: true,
      },
      ctx,
    );
    // still drawn (geometry present)…
    expect(attrs).toContain('stroke-width="1"');
    // …but reported as an approximation, not silently faithful.
    expect(ctx.degradations).toHaveLength(1);
    expect(ctx.degradations[0]!.code).toBe('stroke-alignment-approximated');
    expect(ctx.degradations[0]!.kind).toBe('approximated');
  });

  it('emits dash pattern, cap, and phase', () => {
    const attrs = strokeToAttrs(
      {
        paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
        weight: uniformValue(3),
        opacity: 1,
        position: 'center',
        visible: true,
        dashPattern: [6, 2],
        dashCap: 'round',
        dashOffset: 1.5,
      },
      makeCtx(),
    );
    expect(attrs).toContain('stroke-dasharray="6 2"');
    expect(attrs).toContain('stroke-linecap="round"');
    expect(attrs).toContain('stroke-dashoffset="1.5"');
  });
});

describe('fillToAttrs — program', () => {
  it('program fill emits no paint and a program-unsupported diagnostic', () => {
    const ctx = makeCtx();
    const attrs = fillToAttrs(
      {
        paint: { type: 'program', programId: 'p', inputs: {} },
        opacity: 1,
        visible: true,
      },
      ctx,
    );
    expect(attrs).toBeNull();
    expect(ctx.degradations.map((d) => d.code)).toEqual([
      'program-unsupported',
    ]);
  });
});
