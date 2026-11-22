import { describe, it, expect } from 'vitest';
import {
  eligibleForLabel,
  layoutContainerLabels,
  truncateToWidth,
  type ContainerLabelColors,
} from '../../../src/rendering/helpers/containerLabelLayout';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { PresenceProvider } from '../../../src/core/PresenceProvider';
import {
  COMPONENT_LABEL_COLOR,
  COMPONENT_SELECTION_COLOR,
  CONTAINER_LABEL_LINE_BOX_EM,
  SECTION_LABEL_PILL_PAD_X_PX,
  SECTION_LABEL_PILL_PAD_Y_PX,
  SECTION_LABEL_PILL_RADIUS_PX,
} from '../../../src/config';

describe('truncateToWidth', () => {
  const measure = (s: string) => s.length;

  it('returns text unchanged when it fits comfortably', () => {
    expect(truncateToWidth('hello', 10, measure)).toBe('hello');
  });

  it('truncates with ellipsis when over maxWidth', () => {
    expect(truncateToWidth('hello', 4, measure)).toBe('hel…');
  });

  it('returns the ellipsis alone when not even one character fits with ellipsis', () => {
    expect(truncateToWidth('hello', 1, measure)).toBe('…');
  });

  it('keeps combining characters and emoji together when truncating', () => {
    expect(truncateToWidth('e\u0301abc', 3, measure)).toBe('e\u0301…');
    expect(truncateToWidth('👩‍💻abc', 4, measure)).toBe('…');
  });

  it('respects custom ellipsis string length', () => {
    // Strict-`<` early-return: `'hello'` (length 5) at budget 5 goes into the
    // truncate path → first 2 chars + '...' = 'he...'.
    expect(truncateToWidth('hello', 5, measure, '...')).toBe('he...');
  });
});

function makeGraph(nodes: Record<string, BaseNode>) {
  return {
    getParent: (id: string) => {
      const n = nodes[id];
      if (!n || n.parentId === null) return null;
      return nodes[n.parentId] ?? null;
    },
  };
}

function makeNode(
  partial: Partial<BaseNode> & { id: string; type: BaseNode['type'] },
): BaseNode {
  return {
    name: partial.id,
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      ...partial.components,
    },
    ...partial,
  } as BaseNode;
}

describe('eligibleForLabel', () => {
  it('returns true for a visible frame', () => {
    const node = makeNode({
      id: 'f',
      type: 'frame',
      components: {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        children: { clipContent: true },
      },
    });
    expect(eligibleForLabel(node, makeGraph({ f: node }))).toBe(true);
  });

  it('returns false for a primitive (rect)', () => {
    const node = makeNode({ id: 'r', type: 'rect' });
    expect(eligibleForLabel(node, makeGraph({ r: node }))).toBe(false);
  });

  it('returns false for a group (box-less container, no label)', () => {
    // A group acceptsChildren but is constraint-less (constrainsChildren: false)
    // — it has no persistent box to anchor a label to, so it must show none.
    const node = makeNode({
      id: 'g',
      type: 'group',
      components: {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        children: { clipContent: false },
      },
    });
    expect(eligibleForLabel(node, makeGraph({ g: node }))).toBe(false);
  });

  it('returns false for a hidden frame', () => {
    const node = makeNode({
      id: 'f',
      type: 'frame',
      components: {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: false,
          locked: false,
          blendMode: 'normal',
        },
        children: { clipContent: true },
      },
    });
    expect(eligibleForLabel(node, makeGraph({ f: node }))).toBe(false);
  });

  it('returns true for a component set', () => {
    const set = makeNode({
      id: 's',
      type: 'frame',
      components: {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        children: { clipContent: false },
        componentSet: { defaultVariantId: 'v', variantAxes: [] },
        componentVariant: { coordinates: {} },
      },
    });
    expect(eligibleForLabel(set, makeGraph({ s: set }))).toBe(true);
  });

  it('returns false for a variant (child of a component set)', () => {
    const set = makeNode({
      id: 's',
      type: 'frame',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        children: { clipContent: false },
        componentSet: { defaultVariantId: 'v', variantAxes: [] },
        componentVariant: { coordinates: {} },
      },
    });
    const variant = makeNode({
      id: 'v',
      type: 'frame',
      parentId: 's',
      components: {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        children: { clipContent: true },
        componentVariant: { coordinates: {} },
      },
    });
    expect(eligibleForLabel(variant, makeGraph({ s: set, v: variant }))).toBe(
      false,
    );
  });

  it('returns false for a frame nested inside another frame', () => {
    const outer = makeNode({
      id: 'outer',
      type: 'frame',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        children: { clipContent: true },
      },
    });
    const inner = makeNode({
      id: 'inner',
      type: 'frame',
      parentId: 'outer',
      components: {
        transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        children: { clipContent: true },
      },
    });
    expect(eligibleForLabel(inner, makeGraph({ outer, inner }))).toBe(false);
  });

  it('returns false for a frame nested inside a group (group hides child labels, like a frame)', () => {
    const group = makeNode({
      id: 'g',
      type: 'group',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        children: { clipContent: false },
      },
    });
    const inner = makeNode({
      id: 'inner',
      type: 'frame',
      parentId: 'g',
      components: {
        transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        children: { clipContent: true },
      },
    });
    expect(eligibleForLabel(inner, makeGraph({ g: group, inner }))).toBe(false);
  });

  it('returns true for a frame inside a section (section is organizational)', () => {
    const section = makeNode({
      id: 'sec',
      type: 'section',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        children: { clipContent: false },
      },
    });
    const inner = makeNode({
      id: 'inner',
      type: 'frame',
      parentId: 'sec',
      components: {
        transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        children: { clipContent: true },
      },
    });
    expect(eligibleForLabel(inner, makeGraph({ sec: section, inner }))).toBe(
      true,
    );
  });

  it('returns true for a section nested inside another section', () => {
    const outer = makeNode({
      id: 'outer',
      type: 'section',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        children: { clipContent: false },
      },
    });
    const inner = makeNode({
      id: 'inner',
      type: 'section',
      parentId: 'outer',
      components: {
        transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
        children: { clipContent: false },
      },
    });
    expect(eligibleForLabel(inner, makeGraph({ outer, inner }))).toBe(true);
  });
});

// ── layoutContainerLabels (the shared pass) ──────────────────────────────────

function lframe(
  id: string,
  name: string,
  over: Partial<BaseNode['components']['transform']> = {},
  components: Partial<BaseNode['components']> = {},
): BaseNode {
  return {
    id,
    type: 'frame',
    name,
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0, ...over },
      appearance: {
        opacity: 1,
        visible: true,
        locked: false,
        blendMode: 'normal',
      },
      children: { clipContent: true },
      ...components,
    },
  } as BaseNode;
}

function lgraph(nodes: Record<string, BaseNode>): SceneGraphLike {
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

const lpresence: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

const COLORS: ContainerLabelColors = {
  ordinary: { idle: 0x555555, active: 0x0d99ff },
  component: {
    idle: COMPONENT_LABEL_COLOR >>> 8,
    active: COMPONENT_SELECTION_COLOR >>> 8,
  },
};
// 8px/char wide, height = fontSize.
const lmeasure = (text: string, fontSize: number) => ({
  width: text.length * 8,
  height: fontSize,
});

function layoutInputs(
  over: Partial<Parameters<typeof layoutContainerLabels>[0]> = {},
) {
  return {
    graph: lgraph({}),
    presence: lpresence,
    worldTransformCache: new WorldTransformCache(),
    viewport: { x: 0, y: 0, scale: 1 },
    selectedIds: new Set<string>(),
    hoveredId: null,
    colors: COLORS,
    pill: PILL,
    measure: lmeasure,
    ...over,
  };
}

const PILL = { background: 0xffffffff, border: 0x00000026, ink: 0x1f1f1f };

describe('layoutContainerLabels', () => {
  it('names a section in a pill whose padded tag is its footprint', () => {
    const section = {
      ...lframe('s', 'Section 5', { x: 10, y: 20, width: 300, height: 200 }),
      type: 'section' as BaseNode['type'],
    };
    const frame = lframe('f', 'Frame', { x: 400, y: 20, width: 300, height: 200 });
    const out = layoutContainerLabels(
      layoutInputs({ graph: lgraph({ s: section, f: frame }) }),
    );
    const name = out.find((label) => label.nodeId === 's')!;
    expect(name.pill).toEqual({
      background: PILL.background,
      border: PILL.border,
      padXPx: SECTION_LABEL_PILL_PAD_X_PX,
      padYPx: SECTION_LABEL_PILL_PAD_Y_PX,
      radiusPx: SECTION_LABEL_PILL_RADIUS_PX,
    });
    // An idle section name reads in the pill's ink, not the frame-label grey.
    expect(name.color).toBe(PILL.ink);
    const { aabb } = name.bounds;
    expect(aabb.width).toBeCloseTo(
      'Section 5'.length * 8 + 2 * SECTION_LABEL_PILL_PAD_X_PX,
    );
    expect(aabb.height).toBeCloseTo(
      name.fontSize * CONTAINER_LABEL_LINE_BOX_EM + 2 * SECTION_LABEL_PILL_PAD_Y_PX,
    );
    // The tag's near side sits the usual gap above the section's edge.
    expect(aabb.y + aabb.height).toBeCloseTo(20 - 6);
    expect(out.find((label) => label.nodeId === 'f')!.pill).toBeNull();
  });

  it('lays out, and measures, only the labels near the window it is given', () => {
    const graph = lgraph({
      near: lframe('near', 'Near', { x: 10, y: 20, width: 200, height: 80 }),
      far: lframe('far', 'Far', { x: 50_000, y: 20, width: 200, height: 80 }),
    });
    const measured: string[] = [];
    const measure: typeof lmeasure = (text, fontSize) => {
      measured.push(text);
      return lmeasure(text, fontSize);
    };
    const window = { x: -800, y: -600, width: 2400, height: 1800 };

    const windowed = layoutContainerLabels(
      layoutInputs({ graph, measure, window }),
    );
    expect(windowed.map((label) => label.nodeId)).toEqual(['near']);
    // The far frame's name was never measured: that is the cost being cut.
    expect(measured.some((text) => text.startsWith('Far'))).toBe(false);

    // Without a window the whole page is laid out, as before.
    const whole = layoutContainerLabels(layoutInputs({ graph }));
    expect(whole.map((label) => label.nodeId).sort()).toEqual(['far', 'near']);
    // The near label is the same either way.
    expect(windowed[0]).toEqual(
      whole.find((label) => label.nodeId === 'near'),
    );
  });

  it('lays out one label per eligible frame, anchored on the visual top edge', () => {
    const graph = lgraph({
      a: lframe('a', 'Frame A', { x: 10, y: 20, width: 200, height: 80 }),
    });
    const out = layoutContainerLabels(layoutInputs({ graph }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ nodeId: 'a', text: 'Frame A' });
    expect(out[0]!.placement.edgeIndex).toBe(0);
    expect(out[0]!.placement.anchor).toEqual({ x: 10, y: 20 });
    expect(out[0]!.placement.align).toBe('start');
    // The gap a container name keeps off its frame, written as the number it
    // is rather than read back off the constant that sets it — otherwise the
    // assertion follows any future edit instead of catching it.
    expect(out[0]!.placement.gapPx).toBe(6);
    // The familiar unrotated footprint: text sitting on top of the box, its
    // bottom 6 px above the top edge at y = 20.
    expect(out[0]!.bounds.aabb.x).toBeCloseTo(10, 9);
    expect(out[0]!.bounds.aabb.y + out[0]!.bounds.aabb.height).toBeCloseTo(14, 9);
  });

  it('follows the visual top edge of a quarter-turned frame instead of its local top-left', () => {
    // 200×80 at the origin, turned a quarter turn: the local LEFT edge is the
    // one now facing up, and the local top-left corner has swung to the right.
    const graph = lgraph({
      a: lframe('a', 'Turned', { x: 0, y: 0, width: 200, height: 80, rotation: 90 }),
    });
    const out = layoutContainerLabels(layoutInputs({ graph }));

    expect(out).toHaveLength(1);
    expect(out[0]!.placement.edgeIndex).toBe(3);
    expect(out[0]!.placement.normal.y).toBeLessThan(0);
    // The label paints above the turned box, not beside it. The turn puts the
    // 200-unit side vertical, so the shape spans 200 about its centre (100, 40).
    const boxTop = 40 - 200 / 2;
    expect(out[0]!.bounds.aabb.y + out[0]!.bounds.aabb.height).toBeCloseTo(
      boxTop - 6,
      6,
    );
  });

  it('measures the ellipsis budget against the chosen edge, not the local width', () => {
    // 40 wide × 300 tall, turned a quarter turn: the edge now facing up is 300
    // long, so a name that could never fit in 40 fits without an ellipsis.
    const graph = lgraph({
      a: lframe('a', 'A long frame name', {
        x: 0,
        y: 0,
        width: 40,
        height: 300,
        rotation: 90,
      }),
    });
    const out = layoutContainerLabels(layoutInputs({ graph }));

    expect(out).toHaveLength(1);
    expect(out[0]!.text).toBe('A long frame name');
  });

  it('keeps a wide, short banner’s name when the turn puts its short side up', () => {
    // 900 × 10 turned a quarter turn: the edge now facing up is the 10-unit one.
    // The name no longer FITS, so it truncates — but a frame does not lose its
    // name for half of every turn just because it was rotated. The measure stub
    // is 8 px per character, so a 10 px edge affords the ellipsis and no more.
    const graph = lgraph({
      a: lframe('a', 'Wide but thin', { x: 0, y: 0, width: 900, height: 10, rotation: 90 }),
    });
    const out = layoutContainerLabels(layoutInputs({ graph }));

    expect(out).toHaveLength(1);
    expect(out[0]!.text).toBe('…');
  });

  it('hides a label only when the edge cannot fit even the ellipsis', () => {
    // Below one ellipsis there is nothing truthful left to draw, and drawing it
    // anyway would paint a label wider than the frame it names.
    const tooThin = lgraph({
      a: lframe('a', 'Wide but thin', { x: 0, y: 0, width: 900, height: 4, rotation: 90 }),
    });
    expect(layoutContainerLabels(layoutInputs({ graph: tooThin }))).toEqual([]);

    // At exactly one ellipsis it survives — the boundary is "fits", not "is big".
    const exactlyOne = lgraph({
      a: lframe('a', 'Wide but thin', { x: 0, y: 0, width: 900, height: 8, rotation: 90 }),
    });
    expect(layoutContainerLabels(layoutInputs({ graph: exactlyOne }))[0]!.text).toBe('…');
  });

  it('skips primitives (not eligible)', () => {
    const rect = lframe('r', 'R', { width: 50, height: 50 });
    (rect as unknown as { type: string }).type = 'rect';
    delete (rect.components as { children?: unknown }).children;
    expect(
      layoutContainerLabels(layoutInputs({ graph: lgraph({ r: rect }) })),
    ).toEqual([]);
  });

  it('resolves the idle color (gray) when not selected/hovered/component', () => {
    const graph = lgraph({ a: lframe('a', 'F') });
    expect(layoutContainerLabels(layoutInputs({ graph }))[0]!.color).toBe(
      0x555555,
    );
  });

  it('resolves the selection accent when selected', () => {
    const graph = lgraph({ a: lframe('a', 'F') });
    const out = layoutContainerLabels(
      layoutInputs({ graph, selectedIds: new Set(['a']) }),
    );
    expect(out[0]!.color).toBe(0x0d99ff);
    expect(out[0]!.selected).toBe(true);
  });

  it('resolves the selection accent when hovered', () => {
    const graph = lgraph({ a: lframe('a', 'F') });
    const out = layoutContainerLabels(layoutInputs({ graph, hoveredId: 'a' }));
    expect(out[0]!.color).toBe(0x0d99ff);
    expect(out[0]!.hovered).toBe(true);
  });

  it('resolves the component selection accent for an active component node', () => {
    const graph = lgraph({
      c: lframe(
        'c',
        'Comp',
        {},
        { componentVariant: { coordinates: {} } as never },
      ),
    });
    const out = layoutContainerLabels(
      layoutInputs({ graph, selectedIds: new Set(['c']) }),
    );
    expect(out[0]!.color).toBe(COMPONENT_SELECTION_COLOR >>> 8);
  });

  it('resolves the component selection accent for an eligible container nested under a component', () => {
    const component = lframe(
      'component',
      'Component',
      { width: 800, height: 600 },
      { componentVariant: { coordinates: {} } as never },
    );
    const section = {
      ...lframe('section', 'Section', {
        x: 300,
        y: 300,
        width: 300,
        height: 200,
      }),
      type: 'section' as BaseNode['type'],
      parentId: component.id,
    };
    const child = {
      ...lframe('child', 'Child', { x: 10, y: 20 }),
      parentId: section.id,
    };
    const graph = lgraph({ component, section, child });

    const out = layoutContainerLabels(
      layoutInputs({ graph, selectedIds: new Set([child.id]) }),
    );

    expect(out.find((label) => label.nodeId === child.id)?.color).toBe(
      COMPONENT_SELECTION_COLOR >>> 8,
    );
  });

  it('truncates a name wider than the box to fit with an ellipsis', () => {
    const graph = lgraph({
      a: lframe('a', 'Very long frame name', { width: 40, height: 30 }),
    });
    const out = layoutContainerLabels(layoutInputs({ graph }));
    expect(out[0]!.text.endsWith('…')).toBe(true);
    expect(out[0]!.text.length).toBeLessThan('Very long frame name'.length);
  });

  it('hides a label whose box cannot fit even the ellipsis', () => {
    const graph = lgraph({ a: lframe('a', 'A', { width: 4, height: 100 }) });
    expect(layoutContainerLabels(layoutInputs({ graph }))).toEqual([]);
  });

  it('keeps the larger node and drops a colliding smaller one (largest-area-first)', () => {
    const graph = lgraph({
      big: lframe('big', 'Big frame', { x: 0, y: 0, width: 200, height: 200 }),
      small: lframe('small', 'Small', { x: 2, y: 0, width: 50, height: 50 }),
    });
    const out = layoutContainerLabels(layoutInputs({ graph }));
    const ids = out.map((l) => l.nodeId);
    expect(ids).toContain('big');
    expect(ids).not.toContain('small');
    // Survivors are ordered largest-area-first.
    expect(out[0]!.nodeId).toBe('big');
  });

  it('keeps both labels when they do not collide', () => {
    const graph = lgraph({
      a: lframe('a', 'A frame', { x: 0, y: 0, width: 100, height: 100 }),
      b: lframe('b', 'B frame', { x: 0, y: 400, width: 100, height: 100 }),
    });
    const out = layoutContainerLabels(layoutInputs({ graph }));
    expect(out.map((l) => l.nodeId).sort()).toEqual(['a', 'b']);
  });

  it('measures only the visible name across a page with ten thousand distant frames', () => {
    const frames = Object.fromEntries(Array.from({ length: 10_000 }, (_, index) => [
      String(index), lframe(String(index), 'Frame ' + index, {
        x: index * 1_000, y: 50, width: 200, height: 100,
      }),
    ]));
    const graph = lgraph(frames);
    const measured = new Set<string>();
    const laid = layoutContainerLabels(layoutInputs({
      graph,
      window: { x: 0, y: 0, width: 100, height: 100 },
      measure(text, size) {
        measured.add(text);
        return lmeasure(text, size);
      },
    }));
    expect(laid.map(({ text }) => text)).toEqual(['Frame 0']);
    expect(measured).toEqual(new Set(['…', 'Frame 0']));
  });

  it('keeps text measurement local for a continuous row of edge-adjacent frames', () => {
    // The reverse priority walk encounters these from the visible end first.
    // The frame edges touch, while the short drawn names are far apart.
    const frames = Object.fromEntries(Array.from({ length: 500 }, (_, index) => [
      'id-' + index, lframe('id-' + index, 'F' + index, {
        x: index * 200, y: 50, width: 200, height: 100 + index,
      }),
    ]));
    const measured = new Set<string>();
    const laid = layoutContainerLabels(layoutInputs({
      graph: lgraph(frames),
      window: { x: 0, y: 0, width: 100, height: 100 },
      measure(text, size) {
        measured.add(text);
        return lmeasure(text, size);
      },
    }));
    expect(laid[0]?.text).toBe('F0');
    expect(measured.size).toBeLessThan(5);
  });

  it('preserves the visible winners of a collision chain that starts outside the window', () => {
    const graph = lgraph(Object.fromEntries(
      Array.from({ length: 25 }, (_, i) => [
        String(i), lframe(String(i), 'AA', { x: -210 + i * 10, y: 50, width: 20, height: 100 - i }),
      ]),
    ));
    const visible = (labels: ReturnType<typeof layoutContainerLabels>) =>
      labels.filter(({ bounds }) => bounds.aabb.x >= 0).map(({ nodeId }) => nodeId);
    const whole = layoutContainerLabels(layoutInputs({ graph }));
    const windowed = layoutContainerLabels(layoutInputs({
      graph, window: { x: 0, y: 0, width: 100, height: 100 },
    }));
    expect(visible(windowed)).toEqual(visible(whole));
  });

  it('lets a label that was dropped suppress nothing itself', () => {
    // The rule is that a name is tested against the labels ACTUALLY PLACED, not
    // against every candidate — so a label already suppressed cannot go on to
    // suppress a third. Chained left to right at one height, with `lmeasure`
    // giving 8 px per character and a frame label 6 px above the box:
    //
    //   AA  x 0..16   placed
    //   BB  x 10..26  overlaps AA        → dropped
    //   CC  x 20..36  overlaps BB only   → placed, because BB is not there
    //
    // Areas descend A > B > C, so they are considered in that order.
    const graph = lgraph({
      a: lframe('a', 'AA', { x: 0, y: 100, width: 300, height: 300 }),
      b: lframe('b', 'BB', { x: 10, y: 100, width: 200, height: 200 }),
      c: lframe('c', 'CC', { x: 20, y: 100, width: 100, height: 100 }),
    });
    const out = layoutContainerLabels(layoutInputs({ graph }));
    expect(out.map((l) => l.nodeId)).toEqual(['a', 'c']);
  });

  it('does not treat touching labels as colliding', () => {
    // `AA` occupies x 0..16 and `BB` starts exactly at 16. The shared edge has
    // no area, so both survive — the boundary case that separates "overlaps"
    // from "abuts", and the one an area-free intersection test would fail.
    const graph = lgraph({
      a: lframe('a', 'AA', { x: 0, y: 100, width: 300, height: 300 }),
      b: lframe('b', 'BB', { x: 16, y: 100, width: 200, height: 200 }),
    });
    const out = layoutContainerLabels(layoutInputs({ graph }));
    expect(out.map((l) => l.nodeId)).toEqual(['a', 'b']);
  });
});
