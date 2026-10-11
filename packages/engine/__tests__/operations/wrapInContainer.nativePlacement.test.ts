import { expect, it, vi } from 'vitest';
import * as shared from '@repo/shared';
import { createNode } from '../../src/nodes/factory';
import type { BaseNode } from '../../src/nodes/types';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { SYS_ID, SYS_PARENT_ID, TRANSFORM_WIDTH } from '../../src/scene/keys';
import {
  prepareWrapInContainer,
  wrapInContainer,
} from '../../src/operations/wrapInContainer';
import { fixture, nestedFixture, wrapSnapshot } from './_wrapFixture';

function hasNodeReader(
  value: unknown,
): value is Pick<ReadonlyMap<string, BaseNode>, 'get'> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'get' in value &&
    typeof value.get === 'function'
  );
}

/** Individually valid skews can compose to a singular world matrix. */
function singularParentMutation(f: ReturnType<typeof fixture>) {
  const intermediate = createNode('frame', {
    transform: {
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      skew: 89.99999,
    },
  });
  intermediate.id = 'near-singular';
  f.graph.addNode(intermediate, 'root');
  return () => {
    f.graph.moveNode('parent', intermediate.id);
    f.graph.updateComponent('parent', 'transform', { skew: 89.99999 });
  };
}

it('reads each shared root only for child worlds and one target inverse', () => {
  const f = nestedFixture();
  const owner: unknown = Reflect.get(f.graph, 'shadow');
  if (!hasNodeReader(owner)) throw new Error('Native shadow reader is missing');
  const reads = vi.spyOn(owner, 'get');
  try {
    expect(SceneGraph.readNativeMutationRevision(f.graph)?.complete).toBe(true);
    expect(prepareWrapInContainer(f.graph, ['a', 'b'], 'frame')).toBeTruthy();
    // Two bounds worlds + two placement worlds + one target-parent world.
    // Full DCA and repeated inverse would add three redundant root reads.
    expect(reads.mock.calls.filter(([id]) => id === 'root')).toHaveLength(5);
    expect(SceneGraph.readNativeMutationRevision(f.graph)?.complete).toBe(true);
  } finally {
    reads.mockRestore();
    f.dispose();
  }
});

it('retains the full ancestor check when a box skips world-corner validation', () => {
  const f = nestedFixture();
  f.nodes.get('a')!.set(TRANSFORM_WIDTH, Number.NaN);
  const owner: unknown = Reflect.get(f.graph, 'shadow');
  if (!hasNodeReader(owner)) throw new Error('Native shadow reader is missing');
  const reads = vi.spyOn(owner, 'get');
  try {
    expect(SceneGraph.readNativeMutationRevision(f.graph)?.complete).toBe(true);
    expect(prepareWrapInContainer(f.graph, ['a', 'b'], 'frame')).toBeTruthy();
    // One bounds world + two placement worlds + one inverse + two DCA paths.
    expect(reads.mock.calls.filter(([id]) => id === 'root')).toHaveLength(6);
  } finally {
    reads.mockRestore();
    f.dispose();
  }
});

it.each(['empty', 'missing', 'alias'])(
  'preserves legacy DCA for a %s parent identity',
  (kind) => {
    const left = fixture();
    const right = fixture();
    const parentId = kind === 'empty' ? '' : 'parent-key';
    const parent = createNode('frame');
    parent.id = parentId;
    try {
      for (const f of [left, right]) {
        if (kind !== 'missing') f.graph.addNode(parent);
        f.doc.transact(() => {
          f.nodes.get('a')!.set(SYS_PARENT_ID, parentId);
          f.nodes.get('b')!.set(SYS_PARENT_ID, parentId);
          if (kind === 'alias')
            f.nodes.get(parentId)!.set(SYS_ID, 'hydrated-parent');
        });
      }
      const prepared = prepareWrapInContainer(left.graph, ['a', 'b'], 'frame');
      if (!prepared) throw new Error('Expected native placement');
      expect(prepared.container.parentId).toBeNull();
      prepared.materialize(prepared.container, new Map());
      const legacyId = wrapInContainer(right.graph, ['a', 'b'], 'frame');
      if (!legacyId) throw new Error('Expected legacy placement');
      expect(wrapSnapshot(left.graph, prepared.container.id)).toEqual(
        wrapSnapshot(right.graph, legacyId),
      );
    } finally {
      left.dispose();
      right.dispose();
    }
  },
);

it('retains the stale-source boundary after an ID callback changes the shared parent', () => {
  const f = nestedFixture();
  const makeSingular = singularParentMutation(f);
  const id = vi.spyOn(shared, 'generateId').mockImplementation(() => {
    makeSingular();
    f.graph.moveNode('b', 'other');
    return 'callback-wrapper';
  });
  try {
    // The current DCA is root, whose matrix is invertible. Reusing the old
    // shared parent would throw singularity before the existing stale check.
    expect(() => prepareWrapInContainer(f.graph, ['a', 'b'], 'frame')).toThrow(
      /source is stale/,
    );
    expect(f.graph.getNode('callback-wrapper')).toBeUndefined();
    expect(f.graph.getNode('b')?.parentId).toBe('other');
  } finally {
    id.mockRestore();
    f.dispose();
  }
});

it.each([false, true])(
  'matches legacy singular/cycle error precedence (cycle=%s)',
  (cycle) => {
    const left = nestedFixture();
    const right = nestedFixture();
    try {
      for (const f of [left, right]) {
        singularParentMutation(f)();
        if (cycle) f.nodes.get('a')!.set(SYS_PARENT_ID, 'a');
      }
      const expected = cycle
        ? /nodeWorldAffine\('a'\): cycle detected at node 'a'/
        : /singular/;
      const before = {
        nodes: structuredClone([...left.graph.getAllNodes()]),
        roots: [...left.graph.getRootIds()],
        version: left.graph.getVersion(),
      };
      expect(() =>
        prepareWrapInContainer(left.graph, ['a', 'b'], 'frame'),
      ).toThrow(expected);
      expect(() => wrapInContainer(right.graph, ['a', 'b'], 'frame')).toThrow(
        expected,
      );
      expect(structuredClone([...left.graph.getAllNodes()])).toEqual(
        before.nodes,
      );
      expect(left.graph.getRootIds()).toEqual(before.roots);
      expect(left.graph.getVersion()).toBe(before.version);
    } finally {
      left.dispose();
      right.dispose();
    }
  },
);


it('rechecks sibling facts when an ID callback mutates a borrowed parent without a revision', () => {
  const f = nestedFixture();
  const version = f.graph.getVersion();
  const id = vi.spyOn(shared, 'generateId').mockImplementation(() => {
    f.graph.getNode('a')!.parentId = 'other';
    return 'borrowed-parent-wrapper';
  });
  try {
    const prepared = prepareWrapInContainer(f.graph, ['a', 'b'], 'frame');
    if (!prepared) throw new Error('Expected native placement');
    expect(f.graph.getVersion()).toBe(version);
    expect(SceneGraph.readNativeMutationRevision(f.graph)?.complete).toBe(true);
    expect(prepared.container.parentId).toBe('root');
  } finally {
    id.mockRestore();
    f.dispose();
  }
});
