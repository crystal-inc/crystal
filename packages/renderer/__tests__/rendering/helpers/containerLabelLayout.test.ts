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

describe('eligibleForLabel', () => {
  it('admits visible boxed containers according to their parent family', () => {
    const frame = lframe('frame', 'Frame');
    const primitive: BaseNode = {
      id: 'primitive',
      type: 'rect',
      name: 'Rect',
      parentId: null,
      components: {
        transform: frame.components.transform,
        appearance: frame.components.appearance,
      },
    };
    const group = {
      ...lframe('group', 'Group', {}, { children: { clipContent: false } }),
      type: 'group' as const,
    };
    const hidden = lframe(
      'hidden',
      'Hidden',
      {},
      {
        appearance: { ...frame.components.appearance, visible: false },
      },
    );
    const set = lframe(
      'set',
      'Component set',
      {},
      {
        children: { clipContent: false },
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        componentVariant: { coordinates: {} },
      },
    );
    const variant = {
      ...lframe(
        'variant',
        'Variant',
        {},
        { componentVariant: { coordinates: {} } },
      ),
      parentId: set.id,
    };
    const section = {
      ...lframe('section', 'Section', {}, { children: { clipContent: false } }),
      type: 'section' as const,
    };
    const underFrame = { ...lframe('underFrame', 'Child'), parentId: frame.id };
    const underGroup = { ...lframe('underGroup', 'Child'), parentId: group.id };
    const underSection = {
      ...lframe('underSection', 'Child'),
      parentId: section.id,
    };
    const nestedSection = {
      ...section,
      id: 'nestedSection',
      parentId: section.id,
    };
    const nodes = {
      frame,
      primitive,
      group,
      hidden,
      set,
      variant,
      section,
      underFrame,
      underGroup,
      underSection,
      nestedSection,
    };
    const graph = makeGraph(nodes);

    expect(
      Object.fromEntries(
        Object.entries(nodes).map(([id, node]) => [
          id,
          eligibleForLabel(node, graph),
        ]),
      ),
    ).toEqual({
      frame: true,
      primitive: false,
      group: false,
      hidden: false,
      set: true,
      variant: false,
      section: true,
      underFrame: false,
      underGroup: false,
      underSection: true,
      nestedSection: true,
    });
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
  it('uses the regular frame name and trailing slot for a Code work status', () => {
    const frame = lframe('f', 'Project', { x: 10, y: 100, width: 300 });
    const inputs = layoutInputs({
      graph: lgraph({ f: frame }),
      statusIds: new Set(['f']),
    });
    const [idle] = layoutContainerLabels(inputs);
    const [working] = layoutContainerLabels({
      ...inputs,
      workingStatusIds: new Set(['f']),
    });
    expect(idle?.pill).toBeNull();
    expect(idle?.statusControl?.worldAnchor).toEqual({ x: 310, y: 100 });
    expect(working).toEqual({
      ...idle,
      statusControl: { ...idle?.statusControl, working: true },
    });
    expect(working?.workingIndicator).toBeUndefined();
  });

  it('preserves the name and the original working indicator on narrow Design frames', () => {
    const idle = lframe('idle', 'Narrow frame', { width: 26 });
    const working = lframe('working', 'Working frame', { x: 100, width: 16 });
    const labels = layoutContainerLabels(
      layoutInputs({
        graph: lgraph({ idle, working }),
        statusIds: new Set(['idle', 'working']),
        workingFrameIds: new Set(['working']),
      }),
    );
    const idleLabel = labels.find((label) => label.nodeId === 'idle');
    const workingLabel = labels.find((label) => label.nodeId === 'working');
    expect(idleLabel?.text).toBe('Na…');
    expect(idleLabel?.statusControl).toBeUndefined();
    const codeLabel = layoutContainerLabels(
      layoutInputs({
        graph: lgraph({ idle }),
        statusIds: new Set(['idle']),
        persistentStatusIds: new Set(['idle']),
      }),
    )[0];
    expect(codeLabel?.statusControl).toBeDefined();
    expect(codeLabel?.pill).toBeNull();
    expect(workingLabel?.workingIndicator).toBeDefined();
    expect(workingLabel?.statusControl).toBeUndefined();
  });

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

  it('fits the name against the visual edge and skips ineligible boxes', () => {
    const graph = lgraph({
      tall: lframe('tall', 'A long frame name', {
        x: 500,
        width: 40,
        height: 300,
        rotation: 90,
      }),
      // Rotating a wide banner exposes its short edge. At 8 px per character,
      // only the ellipsis fits at 10 and 8 px, and nothing fits at 4 px.
      thin: lframe('thin', 'Wide but thin', {
        x: 1000,
        width: 900,
        height: 10,
        rotation: 90,
      }),
      exact: lframe('exact', 'Wide but thin', {
        width: 900,
        height: 8,
        rotation: 90,
      }),
      tooThin: lframe('tooThin', 'Wide but thin', {
        x: 1500,
        width: 900,
        height: 4,
        rotation: 90,
      }),
      truncated: lframe('truncated', 'Very long frame name', {
        x: 2000,
        width: 40,
        height: 30,
      }),
      tooNarrow: lframe('tooNarrow', 'A', { x: 2500, width: 4, height: 100 }),
      primitive: {
        id: 'primitive',
        type: 'rect',
        name: 'R',
        parentId: null,
        components: {
          transform: { x: 3000, y: 0, width: 50, height: 50, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
        },
      },
    });
    const out = layoutContainerLabels(layoutInputs({ graph }));

    expect(out).toHaveLength(4);
    expect(
      Object.fromEntries(out.map(({ nodeId, text }) => [nodeId, text])),
    ).toEqual({
      tall: 'A long frame name',
      thin: '…',
      exact: '…',
      truncated: 'Very…',
    });
  });

  it('paints idle, selected and hovered names in one pass', () => {
    const graph = lgraph({
      idle: lframe('idle', 'F'),
      selected: lframe('selected', 'F', { x: 300 }),
      hovered: lframe('hovered', 'F', { x: 600 }),
    });
    const out = layoutContainerLabels(
      layoutInputs({
        graph,
        selectedIds: new Set(['selected']),
        hoveredId: 'hovered',
      }),
    );
    const states = out.map(
      ({ nodeId, color, selected, hovered }) =>
        [nodeId, { color, selected, hovered }] as const,
    );

    expect(out).toHaveLength(3);
    expect(Object.fromEntries(states)).toEqual({
      idle: { color: 0x555555, selected: false, hovered: false },
      selected: { color: 0x0d99ff, selected: true, hovered: false },
      hovered: { color: 0x0d99ff, selected: false, hovered: true },
    });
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
