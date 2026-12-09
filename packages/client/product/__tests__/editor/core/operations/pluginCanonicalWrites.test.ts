import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { updateNode } from '@/features/editor/core/operations/updateNode';
import { replaceCollectionItems } from '@/features/editor/core/operations/replaceCollectionItems';
import { openEditorDoc } from '../../../_editorDoc';

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe('canonical plugin write operations', () => {
  it('renames one node', async () => {
    const { doc, graph, cleanup } = await openEditorDoc('plugin-rename');
    cleanups.push(cleanup);
    await doc.atomic('seed', () => {
      graph.addNode({
        ...createTestNode('rect'),
        id: 'node',
        name: 'Original',
      });
    });

    const result = await updateNode({
      nodeId: 'node',
      patch: { name: 'Renamed' },
    });

    expect(result.ok).toBe(true);
    expect(graph.getNode('node')!.name).toBe('Renamed');
  });

  it('replaces a complete typed collection', async () => {
    const { doc, graph, cleanup } = await openEditorDoc('plugin-collection');
    cleanups.push(cleanup);
    await doc.atomic('seed', () => {
      graph.addNode({ ...createTestNode('rect'), id: 'node' });
    });
    const fills = [
      {
        paint: { type: 'solid' as const, color: { r: 1, g: 0, b: 0, a: 1 } },
        opacity: 1,
        visible: true,
      },
    ];

    const result = await replaceCollectionItems({
      nodeId: 'node',
      collection: 'fills',
      items: fills,
    });

    expect(result.ok).toBe(true);
    const stored = graph.getNode('node')!.components.fills!.fills;
    // The written items, each given its own identity by the graph.
    expect(stored).toMatchObject(fills);
    expect(stored[0]!.referenceId).toEqual(expect.any(String));
  });
});
