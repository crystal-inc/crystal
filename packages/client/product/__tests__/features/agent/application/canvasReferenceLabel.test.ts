import { expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { readCanvasReferenceLabel } from '@/features/agent/application/canvasReferenceLabel';

it('keeps a stored foreign workspace label when the current workspace has the same node ID', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  page.sceneGraph.addNode({
    ...createTestNode('frame'),
    id: 'hero',
    name: 'Local Hero',
  });
  try {
    expect(
      readCanvasReferenceLabel(doc, {
        label: 'Foreign Hero',
        nodeIds: ['hero'],
        source: { documentId: 'foreign-workspace', pageId: 'foreign-page' },
      }),
    ).toBe('Foreign Hero');
    expect(
      readCanvasReferenceLabel(doc, {
        label: 'Old local name',
        nodeIds: ['hero'],
        source: { documentId: doc.id, pageId: page.id },
      }),
    ).toBe('Local Hero');
    expect(
      readCanvasReferenceLabel(doc, {
        label: 'Legacy name',
        nodeIds: ['hero'],
      }),
    ).toBe('Local Hero');
  } finally {
    await doc.destroy();
  }
});
