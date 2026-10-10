import { describe, expect, it, vi } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT, type FlexLayout } from '@repo/engine/layout';
import {
  prepareWrapInContainer,
  wrapInContainer,
} from '@repo/engine/operations';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';
import {
  materializePreparedContainerWrap,
  materializeSceneGeometry,
  SceneGeometryProjection,
} from '../../src/systems/SceneGeometryProjection';

function snapshot(graph: SceneGraph, wrapperId: string) {
  const alias = (id: string | null) => (id === wrapperId ? 'wrapper' : id);
  return [...graph.getAllNodes()]
    .map(([id, node]) => ({
      ...node,
      id: alias(id),
      parentId: alias(node.parentId),
      children: graph.getChildIds(id).map(alias),
    }))
    .sort((left, right) => left.id!.localeCompare(right.id!));
}

function seed(graph: SceneGraph, nodes: readonly BaseNode[]) {
  graph.batchUpdate(() => {
    for (const node of nodes) {
      graph.addNode(structuredClone(node), node.parentId);
    }
  });
}

function fixture(nested: boolean) {
  const nodes: BaseNode[] = [];
  const add = (type: BaseNode['type'], id: string, parentId: string | null) => {
    const node = createNode(type, {
      transform: {
        x: nodes.length * 31,
        y: 12,
        width: 21,
        height: 17,
        rotation: 0,
      },
    });
    node.id = id;
    node.parentId = parentId;
    nodes.push(node);
    return node;
  };
  let parentId: string | null = null;
  if (nested) {
    const parent = add('frame', 'rotated-parent', null);
    parent.components.transform.rotation = 30;
    parentId = parent.id;
    add('group', 'outer-group', parentId);
    add('group', 'inner-group', 'outer-group');
  }
  add('rect', 'before', parentId);
  add('rect', 'first', nested ? 'inner-group' : parentId);
  const second = add('ellipse', 'second', parentId);
  second.components.transform.rotation = 23;
  add('rect', 'after', parentId);
  return nodes;
}

describe('prepared wrap geometry publication', () => {
  it('declines a proxy that substitutes the projection without consulting its traps', () => {
    const native = new SceneGeometryProjection();
    let inspected = 0;
    const opaque = new Proxy(native, {
      get(target, key, receiver) {
        inspected += 1;
        return key === 'project'
          ? () => ({
              patches: new Map(),
              passes: 1,
              diagnostics: [],
              stageDurations: [],
            })
          : Reflect.get(target, key, receiver);
      },
      getPrototypeOf(target) {
        inspected += 1;
        return Reflect.getPrototypeOf(target);
      },
      getOwnPropertyDescriptor(target, key) {
        inspected += 1;
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    expect(SceneGeometryProjection.hasCanonicalDefaultStages(opaque)).toBe(
      false,
    );
    expect(inspected).toBe(0);
  });

  it('declines a replaced stage-list getter without invoking it', () => {
    const projection = new SceneGeometryProjection();
    const stages = Object.getOwnPropertyDescriptor(projection, 'stages')!.value;
    let inspected = 0;
    Object.defineProperty(projection, 'stages', {
      get() {
        inspected += 1;
        return stages;
      },
    });
    expect(SceneGeometryProjection.hasCanonicalDefaultStages(projection)).toBe(
      false,
    );
    expect(inspected).toBe(0);
  });

  it.each([false, true])(
    'matches the ordinary wrapping and Flex pipeline with nested=%s',
    (nested) => {
      const nodes = fixture(nested);
      const control = createStandaloneSceneGraph();
      const candidate = createStandaloneSceneGraph();
      const layout: FlexLayout = {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'horizontal',
        sizing: { horizontal: 'hug', vertical: 'hug' },
        distribution: { mode: 'packed', gap: 2.25 },
        padding: { top: 3.25, right: 4.5, bottom: 1.25, left: 2.5 },
      };
      try {
        seed(control, nodes);
        seed(candidate, nodes);
        const ids = ['first', 'second'];
        const controlId = wrapInContainer(control, ids, 'frame')!;
        control.updateComponent(controlId, 'children', { flexLayout: layout });
        materializeSceneGeometry(control, [controlId]);

        const publication = vi.fn();
        const dispose = candidate.subscribeAll(publication);
        const prepared = prepareWrapInContainer(candidate, ids, 'frame');
        expect(prepared).toBeTruthy();
        if (!prepared) throw new Error('Native preparation was declined');
        const container = prepared.container;
        expect(publication).not.toHaveBeenCalled();
        const result = materializePreparedContainerWrap(prepared, {
          ...container,
          components: {
            ...container.components,
            children: { ...container.components.children!, flexLayout: layout },
          },
        });
        expect(result.diagnostics).toEqual([]);
        expect(snapshot(candidate, container.id)).toEqual(
          snapshot(control, controlId),
        );
        expect(
          candidate
            .getRootIds()
            .map((id) => (id === container.id ? 'wrapper' : id)),
        ).toEqual(
          control.getRootIds().map((id) => (id === controlId ? 'wrapper' : id)),
        );
        expect(publication).toHaveBeenCalledTimes(1);
        const settled = materializeSceneGeometry(candidate, [container.id]);
        expect(settled.patches.size).toBe(0);
        expect(publication).toHaveBeenCalledTimes(1);
        dispose();
      } finally {
        control.destroy();
        candidate.destroy();
      }
    },
  );

  it('rejects a noncanonical stage before creating or moving nodes', () => {
    const graph = createStandaloneSceneGraph();
    try {
      seed(graph, fixture(false));
      const before = [...graph.getAllNodes()];
      const prepared = prepareWrapInContainer(
        graph,
        ['first', 'second'],
        'frame',
      );
      if (!prepared) throw new Error('Native preparation was declined');
      const custom = new SceneGeometryProjection({
        stages: [{ name: 'custom', project: () => new Map() }],
      });
      expect(() =>
        materializePreparedContainerWrap(prepared, prepared.container, custom),
      ).toThrow('canonical geometry stages');
      expect([...graph.getAllNodes()]).toEqual(before);
    } finally {
      graph.destroy();
    }
  });
});
