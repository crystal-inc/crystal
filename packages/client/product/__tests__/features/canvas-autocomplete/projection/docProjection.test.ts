import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { acquireProjection } from '@/features/canvas-autocomplete/projection/docProjection';

describe('acquireProjection', () => {
  it('shares one projection per document and destroys it on the last release', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'proj-1' });
    const a = acquireProjection(doc);
    const b = acquireProjection(doc);
    expect(a.projection).toBe(b.projection);
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } }),
      id: 'r1',
    });
    expect(a.projection.current().nodes.has('r1')).toBe(true);
    a.release();
    const again = acquireProjection(doc);
    expect(again.projection).toBe(b.projection);
    again.release();
    b.release();
    const fresh = acquireProjection(doc);
    expect(fresh.projection).not.toBe(b.projection);
    fresh.release();
    await doc.destroy();
  });

  it('treats a second release of the same handle as a no-op', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'proj-2' });
    const a = acquireProjection(doc);
    const b = acquireProjection(doc);
    a.release();
    a.release();
    const again = acquireProjection(doc);
    expect(again.projection).toBe(b.projection);
    again.release();
    b.release();
    await doc.destroy();
  });
});
