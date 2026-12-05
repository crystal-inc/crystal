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

  it('returns the ellipsis alone when not even one character fits with ellipsis', () => {
    expect(truncateToWidth('hello', 1, measure)).toBe('…');
  });

  it('keeps combining characters and emoji together when truncating', () => {
    expect(truncateToWidth('e\u0301abc', 3, measure)).toBe('e\u0301…');
    expect(truncateToWidth('👩‍💻abc', 4, measure)).toBe('…');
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
  const { graph = lgraph({}), ...options } = over;
  return {
    graph,
    presence: lpresence,
    worldTransformCache: new WorldTransformCache(),
    viewport: { x: 0, y: 0, scale: 1 },
    selectedIds: new Set<string>(),
    hoveredId: null,
    colors: COLORS,
    pill: PILL,
    measure: lmeasure,
    ...options,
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

  it('projects an upright name, a quarter-turned name and a section pill in one layout', () => {
    const section = {
      ...lframe('section', 'Section 5', {
        x: 400,
        y: 20,
        width: 300,
        height: 200,
      }),
      type: 'section' as BaseNode['type'],
    };
    const upright = lframe('upright', 'Frame A', {
      x: 10,
      y: 20,
      width: 200,
      height: 80,
    });
    const turned = lframe('turned', 'Turned', {
      x: 900,
      y: 0,
      width: 200,
      height: 80,
      rotation: 90,
    });
    const graph = lgraph({ section, upright, turned });
    const out = layoutContainerLabels(layoutInputs({ graph }));
    expect(out.map(({ nodeId }) => nodeId).sort()).toEqual([
      'section',
      'turned',
      'upright',
    ]);
    const labels = Object.fromEntries(
      out.map((label) => [label.nodeId, label]),
    );
    const sectionName = labels.section!;
    expect(sectionName.pill).toEqual({
      background: PILL.background,
      border: PILL.border,
      padXPx: SECTION_LABEL_PILL_PAD_X_PX,
      padYPx: SECTION_LABEL_PILL_PAD_Y_PX,
      radiusPx: SECTION_LABEL_PILL_RADIUS_PX,
    });
    expect(sectionName.color).toBe(PILL.ink);
    const { aabb } = sectionName.bounds;
    expect(aabb.width).toBeCloseTo(
      'Section 5'.length * 8 + 2 * SECTION_LABEL_PILL_PAD_X_PX,
    );
    expect(aabb.height).toBeCloseTo(
      sectionName.fontSize * CONTAINER_LABEL_LINE_BOX_EM +
        2 * SECTION_LABEL_PILL_PAD_Y_PX,
    );
    expect(aabb.y + aabb.height).toBeCloseTo(14);

    const uprightName = labels.upright!;
    expect(uprightName).toMatchObject({
      text: 'Frame A',
      pill: null,
      placement: {
        edgeIndex: 0,
        anchor: { x: 10, y: 20 },
        align: 'start',
        gapPx: 6,
      },
    });
    expect(uprightName.bounds.aabb.x).toBeCloseTo(10, 9);
    expect(
      uprightName.bounds.aabb.y + uprightName.bounds.aabb.height,
    ).toBeCloseTo(14, 9);

    const turnedName = labels.turned!;
    expect(turnedName.text).toBe('Turned');
    expect(turnedName.placement.edgeIndex).toBe(3);
    expect(turnedName.placement.normal.y).toBeLessThan(0);
    // The quarter turn makes the 200-unit side vertical about center y=40.
    expect(
      turnedName.bounds.aabb.y + turnedName.bounds.aabb.height,
    ).toBeCloseTo(-66, 6);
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
    expect(windowed[0]).toEqual(whole.find((label) => label.nodeId === 'near'));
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

  it('paints ordinary interaction states and selected component-family names together', () => {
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
    const rootComponent = lframe(
      'root-component',
      'Root comp',
      { x: 900 },
      { componentVariant: { coordinates: {} } as never },
    );
    const graph = lgraph({
      component,
      section,
      child,
      [rootComponent.id]: rootComponent,
      idle: lframe('idle', 'Idle', { x: 1200 }),
      selected: lframe('selected', 'Selected', { x: 1500 }),
      hovered: lframe('hovered', 'Hovered', { x: 1800 }),
    });
    const out = layoutContainerLabels(
      layoutInputs({
        graph,
        selectedIds: new Set(['selected', rootComponent.id, child.id]),
        hoveredId: 'hovered',
      }),
    );
    const states = Object.fromEntries(
      out.map(({ nodeId, color, selected, hovered }) => [
        nodeId,
        { color, selected, hovered },
      ]),
    );
    expect(states).toMatchObject({
      idle: { color: 0x555555, selected: false, hovered: false },
      selected: { color: 0x0d99ff, selected: true, hovered: false },
      hovered: { color: 0x0d99ff, selected: false, hovered: true },
      'root-component': {
        color: COMPONENT_SELECTION_COLOR >>> 8,
        selected: true,
        hovered: false,
      },
      child: {
        color: COMPONENT_SELECTION_COLOR >>> 8,
        selected: true,
        hovered: false,
      },
    });
  });

  it('drops the smaller colliding label while keeping two disjoint labels', () => {
    const graph = lgraph({
      small: lframe('small', 'Small', { x: 2, y: 0, width: 50, height: 50 }),
      first: lframe('first', 'A frame', {
        x: 0,
        y: 400,
        width: 100,
        height: 100,
      }),
      big: lframe('big', 'Big frame', { x: 0, y: 0, width: 200, height: 200 }),
      second: lframe('second', 'B frame', {
        x: 400,
        y: 400,
        width: 100,
        height: 100,
      }),
    });
    const out = layoutContainerLabels(layoutInputs({ graph }));
    expect(out[0]?.nodeId).toBe('big');
    expect(out.map(({ nodeId }) => nodeId).sort()).toEqual([
      'big',
      'first',
      'second',
    ]);
  });

  it('measures only the visible name across a page with ten thousand distant frames', () => {
    const frames = Object.fromEntries(
      Array.from({ length: 10_000 }, (_, index) => [
        String(index),
        lframe(String(index), 'Frame ' + index, {
          x: index * 1_000,
          y: 50,
          width: 200,
          height: 100,
        }),
      ]),
    );
    const graph = lgraph(frames);
    const measured = new Set<string>();
    const laid = layoutContainerLabels(
      layoutInputs({
        graph,
        window: { x: 0, y: 0, width: 100, height: 100 },
        measure(text, size) {
          measured.add(text);
          return lmeasure(text, size);
        },
      }),
    );
    expect(laid.map(({ text }) => text)).toEqual(['Frame 0']);
    expect(measured).toEqual(new Set(['…', 'Frame 0']));
  });

  it('keeps text measurement local for a continuous row of edge-adjacent frames', () => {
    // The reverse priority walk encounters these from the visible end first.
    // The frame edges touch, while the short drawn names are far apart.
    const frames = Object.fromEntries(
      Array.from({ length: 500 }, (_, index) => [
        'id-' + index,
        lframe('id-' + index, 'F' + index, {
          x: index * 200,
          y: 50,
          width: 200,
          height: 100 + index,
        }),
      ]),
    );
    const measured = new Set<string>();
    const laid = layoutContainerLabels(
      layoutInputs({
        graph: lgraph(frames),
        window: { x: 0, y: 0, width: 100, height: 100 },
        measure(text, size) {
          measured.add(text);
          return lmeasure(text, size);
        },
      }),
    );
    expect(laid[0]?.text).toBe('F0');
    expect(measured.size).toBeLessThan(5);
  });

  it('preserves the visible winners of a collision chain that starts outside the window', () => {
    const graph = lgraph(
      Object.fromEntries(
        Array.from({ length: 25 }, (_, i) => [
          String(i),
          lframe(String(i), 'AA', {
            x: -210 + i * 10,
            y: 50,
            width: 20,
            height: 100 - i,
          }),
        ]),
      ),
    );
    const visible = (labels: ReturnType<typeof layoutContainerLabels>) =>
      labels
        .filter(({ bounds }) => bounds.aabb.x >= 0)
        .map(({ nodeId }) => nodeId);
    const whole = layoutContainerLabels(layoutInputs({ graph }));
    const windowed = layoutContainerLabels(
      layoutInputs({
        graph,
        window: { x: 0, y: 0, width: 100, height: 100 },
      }),
    );
    expect(visible(windowed)).toEqual(visible(whole));
  });

  it('lets dropped labels suppress nothing and keeps both sides of a touching edge', () => {
    // At y=100, B overlaps A, and C overlaps only B. With descending box
    // areas only B should lose. At y=600, the two 16px names touch exactly.
    const graph = lgraph({
      a: lframe('a', 'AA', { x: 0, y: 100, width: 300, height: 300 }),
      b: lframe('b', 'BB', { x: 10, y: 100, width: 200, height: 200 }),
      c: lframe('c', 'CC', { x: 20, y: 100, width: 100, height: 100 }),
      touchingLeft: lframe('touchingLeft', 'DD', {
        x: 0,
        y: 600,
        width: 280,
        height: 300,
      }),
      touchingRight: lframe('touchingRight', 'EE', {
        x: 16,
        y: 600,
        width: 180,
        height: 200,
      }),
    });
    const out = layoutContainerLabels(layoutInputs({ graph }));
    expect(out.map(({ nodeId }) => nodeId)).toEqual([
      'a',
      'touchingLeft',
      'touchingRight',
      'c',
    ]);
    const left = out.find(({ nodeId }) => nodeId === 'touchingLeft')!.bounds
      .aabb;
    const right = out.find(({ nodeId }) => nodeId === 'touchingRight')!.bounds
      .aabb;
    expect(left.x + left.width).toBe(right.x);
  });
});
