import * as Y from 'yjs';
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
      if (cycle) {
        // Independent fixtures have jittered fractional keys. Use identical CRDT
        // input before comparing roots introduced by native cycle projection.
        const update = Y.mergeUpdates([
          Y.encodeStateAsUpdate(left.doc),
          Y.encodeStateAsUpdate(right.doc),
        ]);
        Y.applyUpdate(left.doc, update);
        Y.applyUpdate(right.doc, update);
        expect(left.graph.getRootIds()).toEqual(right.graph.getRootIds());
        // Main projects corrupt parent intent to a canonical forest.
        const prepared = prepareWrapInContainer(
          left.graph,
          ['a', 'b'],
          'frame',
        );
        if (!prepared) throw new Error('Expected projected native wrap');
        prepared.materialize(prepared.container, new Map());
        const legacyId = wrapInContainer(right.graph, ['a', 'b'], 'frame');
        if (!legacyId) throw new Error('Expected projected ordinary wrap');
        expect(wrapSnapshot(left.graph, prepared.container.id)).toEqual(
          wrapSnapshot(right.graph, legacyId),
        );
        return;
      }
      const expected = /singular/;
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

it('blocks an ID callback from changing the published parent without an editor operation', () => {
  const f = nestedFixture();
  const version = f.graph.getVersion();
  const id = vi.spyOn(shared, 'generateId').mockImplementation(() => {
    expect(Reflect.set(f.graph.getNode('a')!, 'parentId', 'other')).toBe(false);
    return 'borrowed-parent-wrapper';
  });
  try {
    const prepared = prepareWrapInContainer(f.graph, ['a', 'b'], 'frame');
    if (!prepared) throw new Error('Expected native placement');
    expect(f.graph.getVersion()).toBe(version);
    expect(SceneGraph.readNativeMutationRevision(f.graph)?.complete).toBe(true);
    expect(prepared.container.parentId).toBe('parent');
  } finally {
    id.mockRestore();
    f.dispose();
  }
});

it('rejects replacement of a published ancestor scalar with an accessor before wrapper calculation', () => {
  const f = nestedFixture();
  const parent = f.graph.getNode('parent')!;
  const transform = parent.components.transform;
  const original = Object.getOwnPropertyDescriptor(transform, 'width');
  const width = transform.width;
  let reads = 0;
  const id = vi
    .spyOn(shared, 'generateId')
    .mockReturnValue('after-failure-wrapper');
  try {
    expect(() =>
      Object.defineProperty(transform, 'width', {
        configurable: true,
        get() {
          reads += 1;
          if (reads > 1) throw new RangeError('ancestor width changed');
          return width;
        },
      }),
    ).toThrow(TypeError);
    expect(reads).toBe(0);
    expect(id).not.toHaveBeenCalled();
    if (original) Object.defineProperty(transform, 'width', original);
    const prepared = prepareWrapInContainer(f.graph, ['a', 'b'], 'frame');
    expect(prepared?.container.parentId).toBe('parent');
    expect(id).toHaveBeenCalledTimes(1);
    expect(f.graph.getNode('after-failure-wrapper')).toBeUndefined();
  } finally {
    if (original) Object.defineProperty(transform, 'width', original);
    else Reflect.deleteProperty(transform, 'width');
    id.mockRestore();
    f.dispose();
  }
});

it('keeps ancestor geometry stable when an ID callback attempts an untracked rotation change', () => {
  const f = nestedFixture();
  const id = vi.spyOn(shared, 'generateId');
  try {
    const before = prepareWrapInContainer(f.graph, ['a', 'b'], 'frame');
    if (!before) throw new Error('Expected initial placement');
    const beforePosition = before.project().getNode('a')!.components.transform;
    const version = f.graph.getVersion();
    id.mockImplementation(() => {
      expect(
        Reflect.set(
          f.graph.getNode('parent')!.components.transform,
          'rotation',
          90,
        ),
      ).toBe(false);
      return 'borrowed-rotation-wrapper';
    });
    const after = prepareWrapInContainer(f.graph, ['a', 'b'], 'frame');
    if (!after) throw new Error('Expected later placement');
    expect(f.graph.getVersion()).toBe(version);
    // Neither world nor local placement can change through a read-only alias.
    expect(after.container.components.transform).toEqual(
      before.container.components.transform,
    );
    const afterPosition = after.project().getNode('a')!.components.transform;
    expect(afterPosition.x).toBeCloseTo(beforePosition.x, 12);
    expect(afterPosition.y).toBeCloseTo(beforePosition.y, 12);
  } finally {
    id.mockRestore();
    f.dispose();
  }
});
