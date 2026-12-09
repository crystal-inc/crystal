import { describe, it, expect } from 'vitest';
import type { Effect } from '@repo/paint';
import { emitEffectsFilter } from '../../src/svg-export/emitEffects';
import { makeCtx } from './_ctx';

describe('emitEffectsFilter — program', () => {
  it('program effect emits no filter and a program-unsupported diagnostic', () => {
    const ctx = makeCtx();
    const ref = emitEffectsFilter(
      [{ type: 'program', programId: 'p', inputs: {}, visible: true }],
      ctx,
    );
    expect(ref).toBeNull();
    expect(ctx.degradations.map((d) => d.code)).toEqual([
      'program-unsupported',
    ]);
  });
});

describe('emitEffectsFilter', () => {
  it('emits an feDropShadow filter and a url() ref for a drop shadow', () => {
    const ctx = makeCtx();
    const effect: Effect = {
      type: 'dropShadow',
      visible: true,
      radius: 4,
      offset: { x: 2, y: 3 },
      color: { r: 0, g: 0, b: 0, a: 0.5 },
    };
    const ref = emitEffectsFilter([effect], ctx);
    expect(ref).toBe('url(#filter0)');
    const defs = ctx.defs.join('');
    expect(defs).toContain('<filter id="filter0"');
    expect(defs).toContain('<feDropShadow');
    expect(defs).toContain('dx="2"');
    expect(defs).toContain('dy="3"');
    expect(defs).toContain('flood-color="#000000"');
  });

  it('emits an feGaussianBlur for a blur effect', () => {
    const ctx = makeCtx();
    emitEffectsFilter([{ type: 'blur', visible: true, radius: 8 }], ctx);
    expect(ctx.defs.join('')).toContain('<feGaussianBlur');
  });

  it('reports backdrop-unsupported for backgroundBlur (never-silent) and emits no filter', () => {
    const ctx = makeCtx();
    const ref = emitEffectsFilter(
      [{ type: 'backgroundBlur', visible: true, radius: 8 }],
      ctx,
    );
    expect(ref).toBeNull();
    expect(
      ctx.degradations.some((d) => d.code === 'backdrop-unsupported'),
    ).toBe(true);
  });

  it('skips hidden effects', () => {
    const ctx = makeCtx();
    const ref = emitEffectsFilter(
      [{ type: 'dropShadow', visible: false, radius: 4 }],
      ctx,
    );
    expect(ref).toBeNull();
  });

  it('expands a user-space filter for an offset shadow instead of clipping it at the source box', () => {
    const ctx = makeCtx();
    emitEffectsFilter(
      [
        {
          type: 'dropShadow',
          visible: true,
          radius: 4,
          offset: { x: 100, y: 0 },
        },
      ],
      ctx,
      { x: 0, y: 0, width: 20, height: 10 },
    );
    expect(ctx.defs.join('')).toContain(
      'filterUnits="userSpaceOnUse" x="0" y="-6" width="126" height="22"',
    );
  });

  it('expands compounded effects from the previous result and includes shadow spread', () => {
    const ctx = makeCtx();
    emitEffectsFilter(
      [
        {
          type: 'dropShadow',
          visible: true,
          radius: 4,
          spread: 4,
          blendMode: 'multiply',
          offset: { x: 100, y: 0 },
        },
        { type: 'blur', visible: true, radius: 2 },
      ],
      ctx,
      { x: 0, y: 0, width: 20, height: 10 },
    );
    expect(ctx.defs.join('')).toContain(
      'filterUnits="userSpaceOnUse" x="-3" y="-13" width="136" height="36"',
    );
    expect(ctx.degradations).toEqual([
      {
        code: 'effect-property-unsupported',
        detail: 'dropShadow spread is not represented in SVG',
        kind: 'omitted',
      },
      {
        code: 'blend-mode-unsupported',
        detail:
          'dropShadow effect blend mode "multiply" is not represented in SVG',
        kind: 'omitted',
      },
    ]);
  });

  it('preserves ordinary subtree reporting for shadow properties', () => {
    const ctx = makeCtx();
    emitEffectsFilter(
      [
        {
          type: 'dropShadow',
          visible: true,
          radius: 4,
          spread: 4,
          blendMode: 'multiply',
        },
      ],
      ctx,
    );
    expect(ctx.degradations).toEqual([]);
  });
});
