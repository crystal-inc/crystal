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
  return {
    getNode: (id: string) => nodes[id],
    getParent: () => null,
    getChildIds: () => [],
    getRootIds: () => Object.keys(nodes),
    getAllNodes: () => new Map(Object.entries(nodes)),
    getVersion: () => 1,
    getAncestors: () => [],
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
    expect(sel.bbox).toEqual({ x: 10, y: 20, w: 100, h: 50, rotation: 0, skew: 0 });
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
    expect(combined[0]!.bbox).toEqual({ x: 0, y: 0, w: 300, h: 150, rotation: 0, skew: 0 });
    expect(combined[0]!.handleMask).toBe(ALL_HANDLES_MASK);
    expect(result.sizeBadge!.text).toBe('300 × 150');
  });

  it('marks a component node selection with isComponent', () => {
    const node = makeNode('c');
    (node.components as unknown as Record<string, unknown>).component = {};
    const graph = makeGraph({ c: node });
    const result = collectSelectionChrome({
      selectedIds: new Set(['c']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    expect(result.selection[0]!.isComponent).toBe(true);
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

  /**
   * A multi-selection resize stretches its members along the selection box's
   * axes, so a member sitting at an angle to that box becomes a PARALLELOGRAM.
   * The outline has to follow it: the record carries the node's shear as well
   * as its rotation, in radians like every other angle on this wire.
   *
   * The fixture shears AND rotates by different, non-multiple-of-45 angles, so
   * a producer that sent the rotation twice — or swapped the two — reads back
   * wrong.
   */
  it('sends the shear of a sheared node on its selection record', () => {
    const ROTATION = 30;
    const SKEW = -18;
    const graph = makeGraph({
      a: makeNode('a', { x: 10, y: 20, width: 100, height: 50, rotation: ROTATION, skew: SKEW }),
    });
    const result = collectSelectionChrome({
      selectedIds: new Set(['a']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    const bbox = result.selection[0]!.bbox;
    expect(bbox.rotation).toBeCloseTo((ROTATION * Math.PI) / 180, 9);
    expect(bbox.skew).toBeCloseTo((SKEW * Math.PI) / 180, 9);
  });

  /**
   * The per-node outlines a MULTI-selection draws are each that node's own box,
   * so a sheared member's outline is sheared too — even though the box drawn
   * over the whole selection is not.
   */
  it('sends each members own shear on the per-node outlines', () => {
    const SKEW = -18;
    const graph = makeGraph({
      a: makeNode('a', { x: 0, y: 0, width: 100, height: 50, rotation: 30, skew: SKEW }),
      b: makeNode('b', { x: 200, y: 100, width: 100, height: 50 }),
    });
    const result = collectSelectionChrome({
      selectedIds: new Set(['a', 'b']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });
    const outlines = result.selection.filter((s) => !s.showHandles && !s.isDropTarget);
    expect(outlines).toHaveLength(2);
    expect(outlines[0]!.bbox.skew).toBeCloseTo((SKEW * Math.PI) / 180, 9);
    expect(outlines[1]!.bbox.skew).toBe(0);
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
