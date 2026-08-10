import { describe, it, expect } from 'vitest';
import { collectSelectionChrome } from '../../../src/render-core/chrome/collectSelectionChrome';
import { ALL_HANDLES_MASK, HANDLE_BIT } from '../../../src/rendering/helpers/selectionGeometry';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { PresenceProvider } from '../../../src/core/PresenceProvider';

function makeNode(id: string, over: Partial<BaseNode['components']['transform']> = {}, type = 'rect'): BaseNode {
  return {
    id,
    type: type as never,
    name: id,
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0, ...over },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  } as unknown as BaseNode;
}

function makeGraph(nodes: Record<string, BaseNode>): SceneGraphLike {
  const getParent = (id: string): BaseNode | null => {
    const parentId = nodes[id]?.parentId;
    return parentId ? (nodes[parentId] ?? null) : null;
  };
  return {
    getNode: (id: string) => nodes[id],
    getParent,
    getChildIds: () => [],
    getRootIds: () => Object.keys(nodes),
    getAllNodes: () => new Map(Object.entries(nodes)),
    getVersion: () => 1,
    getAncestors: (id: string) => {
      const ancestors: BaseNode[] = [];
      let parent = getParent(id);
      while (parent) {
        ancestors.push(parent);
        parent = getParent(parent.id);
      }
      return ancestors;
    },
  } as unknown as SceneGraphLike;
}

// Presence with no active gesture (committed transforms win).
const noPresence: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

describe('collectSelectionChrome', () => {
  it('returns null when nothing is selected', () => {
    const graph = makeGraph({ a: makeNode('a') });
    const result = collectSelectionChrome({
      selectedIds: new Set(),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    expect(result).toEqual({ selection: [], sizeBadge: null });
  });

  it('emits one selection record with handles + a size badge for a single node', () => {
    const graph = makeGraph({ a: makeNode('a', { x: 10, y: 20, width: 100, height: 50 }) });
    const result = collectSelectionChrome({
      selectedIds: new Set(['a']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    expect(result.selection).toHaveLength(1);
    const sel = result.selection[0]!;
    expect(sel.bbox).toEqual({ x: 10, y: 20, w: 100, h: 50, rotation: 0 });
    expect(sel.showHandles).toBe(true);
    expect(sel.isPrimary).toBe(true);
    expect(sel.handleMask).toBe(ALL_HANDLES_MASK);
    // Size badge anchored below the box, text "100 × 50".
    expect(result.sizeBadge).not.toBeNull();
    expect(result.sizeBadge!.text).toBe('100 × 50');
  });

  it('converts the selected node rotation from engine degrees to wire radians', () => {
    const graph = makeGraph({ a: makeNode('a', { x: 0, y: 0, width: 100, height: 50, rotation: 90 }) });
    const result = collectSelectionChrome({
      selectedIds: new Set(['a']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    // The engine speaks degrees; the chrome wire + Rust paint pass consume radians.
    expect(result.selection[0]!.bbox.rotation).toBeCloseTo(Math.PI / 2, 6);
  });

  it('skips a zero-dimension single selection (no box, no badge)', () => {
    const graph = makeGraph({ a: makeNode('a', { width: 0, height: 50 }) });
    const result = collectSelectionChrome({
      selectedIds: new Set(['a']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    expect(result.selection).toEqual([]);
    expect(result.sizeBadge).toBeNull();
  });

  it('emits per-node records + a handles-bearing combined bbox for multi-select', () => {
    const graph = makeGraph({
      a: makeNode('a', { x: 0, y: 0, width: 100, height: 50 }),
      b: makeNode('b', { x: 200, y: 100, width: 100, height: 50 }),
    });
    const result = collectSelectionChrome({
      selectedIds: new Set(['a', 'b']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    // Two per-node records (no handles) + one combined bbox (with handles).
    expect(result.selection).toHaveLength(3);
    const perNode = result.selection.filter((s) => !s.showHandles);
    const combined = result.selection.filter((s) => s.showHandles);
    expect(perNode).toHaveLength(2);
    expect(combined).toHaveLength(1);
    // Combined bbox spans both nodes: x 0..300, y 0..150.
    expect(combined[0]!.bbox).toEqual({ x: 0, y: 0, w: 300, h: 150, rotation: 0 });
    expect(combined[0]!.handleMask).toBe(ALL_HANDLES_MASK);
    expect(result.sizeBadge!.text).toBe('300 × 150');
  });

  it('uses the component accent for a selected instance', () => {
    const instance = makeNode('instance');
    (instance.components as unknown as Record<string, unknown>).instance = {
      mainComponentId: 'component',
    };
    const graph = makeGraph({ instance });
    const result = collectSelectionChrome({
      selectedIds: new Set(['instance']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    expect(result.selection[0]!.usesComponentAccent).toBe(true);
  });

  it('uses the component accent for a deeply nested child of a component', () => {
    const component = makeNode('component');
    (component.components as unknown as Record<string, unknown>).component = {
      isComponent: true,
    };
    const middle = { ...makeNode('middle'), parentId: component.id };
    const leaf = { ...makeNode('leaf'), parentId: middle.id };
    const graph = makeGraph({ component, middle, leaf });

    const result = collectSelectionChrome({
      selectedIds: new Set([leaf.id]),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });

    expect(result.selection[0]!.usesComponentAccent).toBe(true);
  });

  it('uses the component accent for every record when the whole selection belongs to the component family', () => {
    const component = makeNode('component');
    (component.components as unknown as Record<string, unknown>).component = {
      isComponent: true,
    };
    const instance = makeNode('instance', { x: 200 });
    (instance.components as unknown as Record<string, unknown>).instance = {
      mainComponentId: 'component',
    };
    const graph = makeGraph({ component, instance });
    const result = collectSelectionChrome({
      selectedIds: new Set(['component', 'instance']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });

    expect(result.selection).toHaveLength(3);
    expect(result.selection.every((record) => record.usesComponentAccent)).toBe(true);
  });

  it('keeps every selection record blue when a component descendant is selected with an ordinary node', () => {
    const component = makeNode('component');
    (component.components as unknown as Record<string, unknown>).component = {
      isComponent: true,
    };
    const componentChild = { ...makeNode('component-child'), parentId: component.id };
    const ordinary = makeNode('ordinary', { x: 200 });
    const graph = makeGraph({ component, [componentChild.id]: componentChild, ordinary });
    const result = collectSelectionChrome({
      selectedIds: new Set([componentChild.id, ordinary.id]),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });

    expect(result.selection).toHaveLength(3);
    expect(result.selection.every((record) => !record.usesComponentAccent)).toBe(true);
  });

  it('emits a drop-target record (no handles) when dropTargetFrameId is set', () => {
    const graph = makeGraph({
      a: makeNode('a'),
      frame: makeNode('frame', { x: 0, y: 0, width: 400, height: 400 }, 'frame'),
    });
    const result = collectSelectionChrome({
      selectedIds: new Set(['a']),
      dropTargetFrameId: 'frame',
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    const dropTarget = result.selection.find((s) => s.isDropTarget);
    expect(dropTarget).toBeDefined();
    expect(dropTarget!.showHandles).toBe(false);
    expect(dropTarget!.handleMask).toBe(0);
  });

  it('restricts the handle mask for an auto-width text node', () => {
    const graph = makeGraph({
      t: {
        id: 't',
        type: 'text',
        name: 't',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
          appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
          text: { autoResize: 'auto-width' },
        },
      } as unknown as BaseNode,
    });
    const result = collectSelectionChrome({
      selectedIds: new Set(['t']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    expect(result.selection[0]!.handleMask).toBe(HANDLE_BIT.e | HANDLE_BIT.w);
  });
});
