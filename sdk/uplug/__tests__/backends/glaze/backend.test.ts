import { describe, it, expect } from 'vitest';
import { createGlazeBackend } from '../../../src/backends/glaze';
import { createUniversal } from '../../../src/frontends/universal/universal';
import { nodeId } from '../../../src/ir/operation';
import { Unavailable } from '../../../src/errors';
import type { GlazeSurface } from '../../../src/backends/glaze/surface';

type InsertCall = {
  parentId: string | null;
  node: { type: string; name?: string; components?: Record<string, unknown> };
  index?: number;
};

/**
 * A MINIMAL inline fake {@link GlazeSurface} — records every `insertNode` so a
 * test can assert the node name is carried through (the Task-3 review found it
 * was SILENTLY DROPPED). `snapshots` seeds pre-existing nodes so an edit stream
 * can hydrate + target them (used by the existing-node rename degrade test).
 * A minimal inline fake here (not `_fakeGlaze.ts`) because Task 4 hasn't landed
 * that shared helper yet.
 */
function createFakeGlaze(snapshots: Record<string, ReturnType<GlazeSurface['getNodeSnapshot']>> = {}) {
  const inserts: InsertCall[] = [];
  let n = 0;
  const surface: GlazeSurface = {
    insertNode: async (input) => {
      inserts.push(input);
      return { ok: true, data: { nodeId: `glaze-real-${++n}` } };
    },
    updateComponent: async () => ({ ok: true }),
    insertCollectionItem: async () => ({ ok: true }),
    removeNode: async () => ({ ok: true }),
    getNodeSnapshot: (id) => snapshots[id] ?? null,
    getSelection: () => [],
  };
  return { surface, inserts };
}

describe('createGlazeBackend — node name is carried through insertNode (never silently dropped)', () => {
  it('carries an EXPLICIT name through insertNode', async () => {
    const { surface, inserts } = createFakeGlaze();
    const universal = createUniversal(createGlazeBackend(surface));

    await universal.createRectangle({ name: 'Hero' });

    expect(inserts).toHaveLength(1);
    // The whole point of the fix: name lands on the node, not discarded at flush.
    expect(inserts[0]!.node.name).toBe('Hero');
  });

  it('carries the DEFAULT name (Rectangle) through insertNode — every create names its node', async () => {
    const { surface, inserts } = createFakeGlaze();
    const universal = createUniversal(createGlazeBackend(surface));

    await universal.createRectangle();

    expect(inserts[0]!.node.name).toBe('Rectangle');
  });

  it('degrades HONESTLY on an EXISTING-node rename (throws Unavailable, never a silent drop)', async () => {
    const { surface } = createFakeGlaze({
      a: {
        type: 'rect',
        x: 0,
        y: 0,
        width: 10,
        height: 10,
        rotation: 0,
        name: 'a',
        opacity: 1,
        visible: true,
        locked: false,
      },
    });
    const universal = createUniversal(createGlazeBackend(surface));

    await expect(
      universal.edit('Rename', { hydrate: [nodeId('a')] }, (tx) => {
        tx.node(nodeId('a')).name = 'renamed';
        return nodeId('a');
      }),
    ).rejects.toThrow(Unavailable);
  });
});
