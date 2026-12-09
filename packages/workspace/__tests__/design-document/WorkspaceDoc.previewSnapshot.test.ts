import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceDoc } from '../../src';
import { WorkspaceTesting } from '../../src/testing';

describe('WorkspaceDoc preview snapshots', () => {
  it('captures stable, defensive state and rebuilds an independent ephemeral document', async () => {
    const source = await WorkspaceTesting.open({
      workspaceId: 'preview-source',
    });
    const sourcePage = source.getPages()[0]!;
    sourcePage.sceneGraph.addNode(createTestNode('rect'));
    source.addImage('image-1', new Uint8Array([1, 2, 3]));
    source.addFont({
      id: 'font-1',
      family: 'Inter',
      weight: 400,
      italic: false,
      bytes: new Uint8Array([4, 5, 6]),
    });

    const first = source.captureSnapshot();
    const second = source.captureSnapshot();

    expect(second.update).toEqual(first.update);
    expect(second.revision).toBe(first.revision);
    expect(second.revision).toBe(source.getRevision());

    const clone = await WorkspaceDoc.createEphemeralFromSnapshot(first);
    const clonePage = clone.getPage(sourcePage.id)!;
    const sourceNodeIds = [
      ...sourcePage.sceneGraph.getAllNodes().keys(),
    ].sort();

    expect(clone.hasPersistence()).toBe(false);
    expect(clone.getPages().map((page) => page.id)).toEqual(
      source.getPages().map((page) => page.id),
    );
    expect([...clonePage.sceneGraph.getAllNodes().keys()].sort()).toEqual(
      sourceNodeIds,
    );
    expect(clone.getImage('image-1')).toEqual(new Uint8Array([1, 2, 3]));
    expect(clone.getFont('font-1')).toEqual({
      id: 'font-1',
      family: 'Inter',
      weight: 400,
      italic: false,
      bytes: new Uint8Array([4, 5, 6]),
    });

    // The captured bytes are the caller's copy: corrupting them must not reach
    // either document's own state.
    const sourceRevision = source.getRevision();
    const cloneUpdate = clone.captureSnapshot().update;
    first.update[0] = first.update[0]! ^ 0xff;

    expect(source.getRevision()).toBe(sourceRevision);
    expect(clone.captureSnapshot().update).toEqual(cloneUpdate);

    clone.addPage('Clone-only page');
    clone.addImage('image-1', new Uint8Array([7, 8, 9]));

    expect(source.getPages()).toHaveLength(1);
    expect(source.getImage('image-1')).toEqual(new Uint8Array([1, 2, 3]));

    await clone.destroy();
    await source.destroy();
  });
});
