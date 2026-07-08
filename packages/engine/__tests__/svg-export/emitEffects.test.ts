import { describe, it, expect } from 'vitest';
import type { Effect } from '@repo/paint';
import { emitEffectsFilter } from '../../src/svg-export/emitEffects';
import { makeCtx } from './_ctx';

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
    const ref = emitEffectsFilter([{ type: 'backgroundBlur', visible: true, radius: 8 }], ctx);
    expect(ref).toBeNull();
    expect(ctx.report.build().lossy.some((e) => e.kind === 'backdrop-unsupported')).toBe(true);
  });

  it('skips hidden effects', () => {
    const ctx = makeCtx();
    const ref = emitEffectsFilter([{ type: 'dropShadow', visible: false, radius: 4 }], ctx);
    expect(ref).toBeNull();
  });
});
