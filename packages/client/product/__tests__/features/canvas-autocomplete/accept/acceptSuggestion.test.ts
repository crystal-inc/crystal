import { describe, expect, it } from 'vitest';
import { diff, withNode } from '@repo/crystal-format';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { acceptSuggestions } from '@/features/canvas-autocomplete/accept/acceptSuggestion';
import { acquireProjection } from '@/features/canvas-autocomplete/projection/docProjection';
import type { Suggestion } from '@/features/canvas-autocomplete/types';

/**
 * A real document with a frame `f1` holding rects `a` and `b`, and an insert
 * suggestion — a third rect `d` in the row — built against the live projection's
 * revision, exactly as a request would be. The completion is the projection-level
 * patch the validator would hand over (`diff(base, candidate)`).
 */
async function setup() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `accept-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  page.sceneGraph.addNode(
    {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 400, height: 100, rotation: 0 },
      }),
      id: 'f1',
    },
    null,
  );
  for (const [i, id] of ['a', 'b'].entries())
    page.sceneGraph.addNode(
      {
        ...createNode('rect', {
          transform: { x: i * 120, y: 0, width: 100, height: 80, rotation: 0 },
        }),
        id,
      },
      'f1',
    );
  const handle = acquireProjection(doc);
  const projection = handle.projection;
  const base = projection.current();
  const candidateDoc = withNode(base, {
    id: 'd',
    type: 'rect',
    pageId: page.id,
    parentId: 'f1',
    attrs: { name: 'd', x: 240, y: 0, w: 100, h: 80 },
    text: null,
  });
  const patch = diff(base, candidateDoc);
  const suggestion: Suggestion = {
    requestId: 'r1',
    shape: 'insert',
    pageId: page.id,
    revision: projection.revision,
    completion: {
      kind: 'patch',
      patch,
      candidateDoc,
      addedIds: ['d'],
      changedIds: [],
    },
    key: 'k-d',
    votes: 2,
  };
  return { doc, page, projection, suggestion, release: handle.release };
}

describe('acceptSuggestions', () => {
  it('applies the patch as one labelled undo entry and reports the created ids', async () => {
    const { doc, page, projection, suggestion, release } = await setup();
    const outcome = await acceptSuggestions({
      doc,
      suggestions: [suggestion],
      currentRevision: () => projection.revision,
    });
    expect(outcome).toMatchObject({
      kind: 'applied',
      applied: 1,
      createdIds: ['d'],
    });
    expect(page.sceneGraph.getNode('d')?.parentId).toBe('f1');
    expect(doc.undo.peekUndoLabel()).toBe('Autocomplete');
    doc.undo.undo();
    expect(page.sceneGraph.getNode('d')).toBeUndefined();
    release();
  });

  it('refuses a stale suggestion without writing or adding an undo entry', async () => {
    const { doc, page, projection, suggestion, release } = await setup();
    page.sceneGraph.updateComponent('a', 'transform', { x: 3 });
    expect(projection.revision).not.toBe(suggestion.revision);
    const labelBefore = doc.undo.peekUndoLabel();
    const outcome = await acceptSuggestions({
      doc,
      suggestions: [suggestion],
      currentRevision: () => projection.revision,
    });
    expect(outcome).toEqual({ kind: 'stale' });
    expect(page.sceneGraph.getNode('d')).toBeUndefined();
    expect(doc.undo.peekUndoLabel()).toBe(labelBefore);
    release();
  });

  it('rolls back a compound suggestion when a later operation is rejected', async () => {
    const { doc, page, projection, suggestion, release } = await setup();
    const originalAdd = page.sceneGraph.addNode;
    const child = {
      id: 'd-child',
      type: 'rect' as const,
      pageId: page.id,
      parentId: 'd',
      attrs: { name: 'd-child', x: 10, y: 10, w: 20, h: 20 },
      text: null,
    };
    const candidateDoc = withNode(suggestion.completion.candidateDoc, child);
    const base = projection.current();
    const compound: Suggestion = {
      ...suggestion,
      completion: {
        kind: 'patch',
        patch: diff(base, candidateDoc),
        candidateDoc,
        addedIds: ['d', 'd-child'],
        changedIds: [],
      },
    };
    const labelBefore = doc.undo.peekUndoLabel();
    page.sceneGraph.addNode = (...args: Parameters<typeof originalAdd>) => {
      if (args[0].id === child.id) throw new Error('synthetic child failure');
      return originalAdd.apply(page.sceneGraph, args);
    };
    try {
      const outcome = await acceptSuggestions({
        doc,
        suggestions: [compound],
        currentRevision: () => projection.revision,
      });
      expect(outcome).toMatchObject({ kind: 'rejected' });
      expect(page.sceneGraph.getNode('d')).toBeUndefined();
      expect(page.sceneGraph.getNode(child.id)).toBeUndefined();
      expect(doc.undo.peekUndoLabel()).toBe(labelBefore);
    } finally {
      page.sceneGraph.addNode = originalAdd;
      release();
    }
  });
});
