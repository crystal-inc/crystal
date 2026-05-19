import { describe, it, expect } from 'vitest';
import { PersistenceBuffer } from '../src/atomic/PersistenceBuffer';

describe('PersistenceBuffer (MVP stub)', () => {
  it('open/commit/discard are callable in order without throwing', () => {
    const buf = new PersistenceBuffer();
    expect(() => buf.open()).not.toThrow();
    expect(() => buf.commit()).not.toThrow();
  });

  it('open/discard cycle works without throwing', () => {
    const buf = new PersistenceBuffer();
    expect(() => buf.open()).not.toThrow();
    expect(() => buf.discard()).not.toThrow();
  });

  it('double-open throws', () => {
    const buf = new PersistenceBuffer();
    buf.open();
    expect(() => buf.open()).toThrow();
  });
});
