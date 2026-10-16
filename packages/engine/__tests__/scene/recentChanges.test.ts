import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { RecentChanges } from '../../src/scene/RecentChanges';

describe('atomic recent node changes', () => {
  it('keeps hierarchy-only delivery independent and promotes real writes in either order', () => {
    const changes = new RecentChanges();
    const reader = changes.createReader();
    changes.recordHierarchyChange('parent');
    const beforeWrite = changes.drainNodeChanges();
    expect(beforeWrite.get('parent')?.hierarchyOnly).toBe(true);
    expect(changes.currentBatch().size).toBe(0);
    changes.recordTouchedChange('parent', new Set(['transform']), false, false);
    changes.recordHierarchyChange('parent');
    const actual = reader.read().get('parent');
    expect(actual?.hierarchyOnly).toBeUndefined();
    expect(actual?.touched).toEqual(new Set(['children', 'transform']));
    expect(beforeWrite.get('parent')?.hierarchyOnly).toBe(true);
    changes.recordHierarchyChange('full');
    changes.recordChanged('full', true);
    changes.recordHierarchyChange('full');
    expect(reader.read().get('full')).toMatchObject({
      touched: undefined,
      positionOnly: undefined,
    });
    expect(
      changes.drainNodeChanges().get('full')?.hierarchyOnly,
    ).toBeUndefined();
    reader.dispose();
  });

  it('unions prefixes and revokes position-only precision before one drain', () => {
    const changes = new RecentChanges();
    changes.recordTouchedChange('a', new Set(['transform']), true, false);
    changes.clearBatch();
    changes.recordTouchedChange('a', new Set(['fills']), undefined, false);
    changes.recordTouchedChange('a', new Set(['transform']), false, false);
    const first = changes.drainNodeChanges();
    expect(first.get('a')).toMatchObject({
      touched: new Set(['transform', 'fills']),
      positionOnly: false,
    });
    expect(changes.drainNodeChanges().size).toBe(0);
    changes.recordTouchedChange('a', new Set(['transform']), true, false);
    expect(changes.drainNodeChanges().get('a')?.positionOnly).toBe(true);
    expect(first.get('a')?.positionOnly).toBe(false);
    expect(first.get('a')?.touched).toEqual(new Set(['transform', 'fills']));
  });

  it('keeps a structural change full across later narrow batches until drain', () => {
    const changes = new RecentChanges();
    changes.recordTouchedChange('a', new Set(['transform']), true, false);
    changes.recordChanged('a', true);
    changes.clearBatch();
    changes.recordTouchedChange('a', new Set(['transform']), true, false);
    expect(changes.drainNodeChanges().get('a')).toMatchObject({
      touched: undefined,
      positionOnly: undefined,
    });
    changes.recordTouchedChange('a', new Set(['transform']), true, false);
    expect(changes.drainNodeChanges().get('a')?.positionOnly).toBe(true);
  });

  it('owns its metadata independently of the observer and per-batch subscribers', () => {
    const changes = new RecentChanges();
    const prefixes = new Set<'transform' | 'fills'>(['transform']);
    changes.recordTouchedChange('a', prefixes, true, false);
    prefixes.add('fills');
    const published = changes.currentBatch();
    changes.clearBatch();
    changes.recordTouchedChange('b', new Set(['fills']), undefined, false);
    expect([...published]).toEqual(['a']);
    const first = changes.drainNodeChanges();
    expect([...first.keys()]).toEqual(['a', 'b']);
    expect(first.get('a')?.touched).toEqual(new Set(['transform']));
    changes.recordTouchedChange('a', new Set(['fills']), undefined, false);
    expect(first.get('a')?.touched).toEqual(new Set(['transform']));
  });
});

it('destroy discards undrained changes without mutating a prior detached journal', () => {
  const graph = createStandaloneSceneGraph();
  const node = createNode('rect');
  graph.addNode(node);
  const prior = graph.getRecentNodeChanges();
  graph.updateComponent(node.id, 'transform', { x: 42 });
  graph.destroy();
  expect(graph.getRecentNodeChanges().size).toBe(0);
  expect([...prior.keys()]).toEqual([node.id]);
  expect(prior.get(node.id)?.touched).toBeUndefined();
});
