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
    expect(result).toEqual({ selection: [], sizeBadges: [] });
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
    // One box, one size badge, text "100 × 50".
    expect(result.sizeBadges).toHaveLength(1);
    expect(result.sizeBadges[0]!.text).toBe('100 × 50');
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
    expect(result.sizeBadges).toEqual([]);
  });

  it('emits per-node records + one handles-bearing box for a single-parent multi-select', () => {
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
    // Two per-node records (no handles) + ONE scope box (with handles): both
    // nodes share a parent, so they are one scope.
    expect(result.selection).toHaveLength(3);
    const perNode = result.selection.filter((s) => !s.showHandles);
    const scopeBoxes = result.selection.filter((s) => s.showHandles);
    expect(perNode).toHaveLength(2);
    expect(scopeBoxes).toHaveLength(1);
    // The scope's box spans both nodes: x 0..300, y 0..150.
    expect(scopeBoxes[0]!.bbox).toEqual({ x: 0, y: 0, w: 300, h: 150, rotation: 0, skew: 0 });
    expect(scopeBoxes[0]!.handleMask).toBe(ALL_HANDLES_MASK);
    expect(result.sizeBadges.map((b) => b.text)).toEqual(['300 × 150']);
  });

  /**
   * MEASURED (probe R5): the number of boxes equals the number of scopes. A
   * selection reaching into two frames draws TWO handle-bearing boxes and two
   * size badges — never one hull over both, whose rotate control would sit on a
   * centre neither group turns about.
   *
   * The two frames are at different offsets and the members are different
   * sizes, so a hull would be a single box wider than either of these.
   */
  it('draws one handle-bearing box and one badge per scope', () => {
    const graph = makeGraph({
      f1: makeNode('f1', { x: 500, y: 300, width: 2000, height: 2000 }, 'frame'),
      f2: makeNode('f2', { x: 1000, y: 700, width: 2000, height: 2000 }, 'frame'),
      a: { ...makeNode('a', { x: 100, y: 100, width: 100, height: 100 }), parentId: 'f1' },
      d: { ...makeNode('d', { x: 150, y: 150, width: 200, height: 100 }), parentId: 'f2' },
    });
    const result = collectSelectionChrome({
      selectedIds: new Set(['a', 'd']),
      dropTargetFrameId: null,
      graph,
      presence: noPresence,
      worldTransformCache: new WorldTransformCache(),
    });

    const primary = result.selection.filter((s) => s.showHandles);
    expect(primary).toHaveLength(2);
    expect(primary.map((s) => ({ ...s.bbox }))).toEqual([
      { x: 600, y: 400, w: 100, h: 100, rotation: 0, skew: 0 },
      { x: 1150, y: 850, w: 200, h: 100, rotation: 0, skew: 0 },
    ]);
    for (const box of primary) expect(box.handleMask).toBe(ALL_HANDLES_MASK);
    // One badge per box, each reporting its OWN size.
    expect(result.sizeBadges.map((b) => b.text)).toEqual(['100 × 100', '200 × 100']);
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
