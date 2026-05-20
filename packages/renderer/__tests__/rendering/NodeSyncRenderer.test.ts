import { describe, it, expect } from 'vitest';
import { NodeSyncRenderer } from '../../src/rendering/NodeSyncRenderer';

describe('NodeSyncRenderer accessors', () => {
  it('getPageContainer returns undefined for unknown page', () => {
    // Pass a minimal stub ShapeFactory if the constructor requires one.
    const r = new NodeSyncRenderer({ create: () => ({} as never) } as never);
    expect(r.getPageContainer('nope')).toBeUndefined();
  });

  it('getPixiApp returns null before init', () => {
    const r = new NodeSyncRenderer({ create: () => ({} as never) } as never);
    expect(r.getPixiApp()).toBeNull();
  });
});
