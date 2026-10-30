import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { collectContainerLabelsChrome } from '../../../src/render-core/chrome/collectContainerLabelsChrome';
import { getRotatedCornersWorld, WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { PresenceProvider } from '../../../src/core/PresenceProvider';
import { FULL_DETAIL } from '../../../src/core/lod';
import {
  CONTAINER_LABEL_COLOR_LIGHT,
  SECTION_LABEL_PILL_DARK,
  SECTION_LABEL_PILL_LIGHT,
  CONTAINER_LABEL_GAP_PX,
  CONTAINER_LABEL_HOVER_ALPHA,
  COMPONENT_LABEL_COLOR,
  COMPONENT_SELECTION_COLOR,
} from '../../../src/config';

function frame(
  id: string,
  name: string,
  over: Partial<BaseNode['components']['transform']> = {},
  components: Partial<BaseNode['components']> = {},
): BaseNode {
  return {
    id,
    type: 'frame' as never,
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
  } as unknown as BaseNode;
}

function makeGraph(nodes: Record<string, BaseNode>): SceneGraphLike {
  return {
    getNode: (id: string) => nodes[id],
    getParent: (id: string) => {
      const n = nodes[id];
      return n?.parentId ? (nodes[n.parentId] ?? null) : null;
    },
    getChildIds: () => [],
    getRootIds: () => Object.keys(nodes),
    getAllNodes: () => new Map(Object.entries(nodes)),
    getVersion: () => 1,
    getAncestors: () => [],
  } as unknown as SceneGraphLike;
}

const noPresence: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

// Deterministic measurer: 8px per char wide, height = fontSize. No DOM canvas.
const measure = (text: string, fontSize: number) => ({
  width: text.length * 8,
  height: fontSize,
});

function inputs(
  over: Partial<Parameters<typeof collectContainerLabelsChrome>[0]> = {},
) {
  return {
    graph: makeGraph({}),
    presence: noPresence,
    worldTransformCache: new WorldTransformCache(),
    viewport: { x: 0, y: 0, scale: 1 },
    selectedIds: new Set<string>(),
    hoveredId: null,
    theme: 'light' as const,
    // Accent arrives packed 0xRRGGBBAA (the chrome-wire format getTheme now emits).
    selectionColor: 0x0d99ffff,
    lodFlags: FULL_DETAIL,
    measure,
    ...over,
  };
}

describe('collectContainerLabelsChrome', () => {
  it('keeps only the focused frame label while a focus frame is given', () => {
    const graph = makeGraph({
      home: frame('home', 'Home', { x: 0, y: 0, width: 300, height: 150 }),
      settings: frame('settings', 'Settings', {
        x: 400,
        y: 0,
        width: 300,
        height: 150,
      }),
    });
    expect(
      collectContainerLabelsChrome(inputs({ graph, focusFrameId: 'home' })).map(
        (l) => l.text,
      ),
    ).toEqual(['Home']);
    expect(
      collectContainerLabelsChrome(inputs({ graph, focusFrameId: null }))
        .map((l) => l.text)
        .sort(),
    ).toEqual(['Home', 'Settings']);
  });

  it('emits nothing when LOD hides container labels', () => {
    const graph = makeGraph({ a: frame('a', 'Frame A') });
    const labels = collectContainerLabelsChrome(
      inputs({
        graph,
        lodFlags: { ...FULL_DETAIL, showContainerLabels: false },
      }),
    );
    expect(labels).toEqual([]);
  });

  it('emits one label per eligible frame carrying the resolved placement of its top edge', () => {
    const graph = makeGraph({
      a: frame('a', 'Frame A', { x: 10, y: 20, width: 200, height: 80 }),
    });
    const labels = collectContainerLabelsChrome(inputs({ graph }));
    expect(labels).toHaveLength(1);
    // Upright frame: the visual top edge IS the local top edge, running left to
    // right from the box's top-left corner, with the outside direction up-screen.
    expect(labels[0]).toMatchObject({
      anchorX: 10,
      anchorY: 20,
      tangentX: 1,
      tangentY: 0,
      normalX: 0,
      normalY: -1,
      gapPx: CONTAINER_LABEL_GAP_PX,
      align: 'start',
      text: 'Frame A',
    });
  });

  it('skips primitives (not eligible)', () => {
    const rect = {
      id: 'r',
      type: 'rect',
      name: 'R',
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal',
        },
      },
    } as unknown as BaseNode;
    const labels = collectContainerLabelsChrome(
      inputs({ graph: makeGraph({ r: rect }) }),
    );
    expect(labels).toEqual([]);
  });

  it("places a rotated frame's name on the edge that is VISUALLY on top", () => {
    // 160° puts the box nearly upside down: its LOCAL top edge is now the
    // lowest thing on screen and the LOCAL BOTTOM edge is the one visually on
    // top. A record still describing the local top-left would put the name
    // under the frame, upside down.
    const graph = makeGraph({
      a: frame('a', 'Turned', {
        x: 0,
        y: 0,
        width: 200,
        height: 100,
        rotation: 160,
      }),
    });
    const label = collectContainerLabelsChrome(inputs({ graph }))[0]!;

    const corners = getRotatedCornersWorld(0, 0, 200, 100, 160, 0);
    // Which edge is visually on top, derived independently of the placement
    // model: the one whose midpoint sits highest (smallest screen y).
    const topEdge = [0, 1, 2, 3].reduce((best, i) => {
      const midY = (corners[i]!.y + corners[(i + 1) % 4]!.y) / 2;
      const bestY = (corners[best]!.y + corners[(best + 1) % 4]!.y) / 2;
      return midY < bestY ? i : best;
    }, 0);
    expect(topEdge).toBe(2); // the LOCAL bottom edge, as promised above

    // The anchor is an endpoint of THAT edge …
    const ends = [corners[topEdge]!, corners[(topEdge + 1) % 4]!];
    expect(
      ends.some(
        (p) =>
          Math.abs(p.x - label.anchorX) < 1e-9 &&
          Math.abs(p.y - label.anchorY) < 1e-9,
      ),
    ).toBe(true);
    // … and it is NOT the box's local top-left, where an unturned placement
    // would have left it.
    expect(Math.hypot(label.anchorX - corners[0]!.x, label.anchorY - corners[0]!.y)).toBeGreaterThan(1);

    // The outward normal points up the screen and is a unit vector square to a
    // unit tangent — the frame the renderer paints the glyphs in.
    expect(label.normalY).toBeLessThan(0);
    expect(Math.hypot(label.tangentX, label.tangentY)).toBeCloseTo(1, 12);
    expect(Math.hypot(label.normalX, label.normalY)).toBeCloseTo(1, 12);
    expect(
      label.tangentX * label.normalX + label.tangentY * label.normalY,
    ).toBeCloseTo(0, 12);
  });

  it('never lets a name read backwards, however the frame is turned', () => {
    // The readable half-plane is `(-90°, +90°]`: a tangent with a negative x
    // component would mirror the glyphs. Following the chosen edge literally
    // would do exactly that for half of every turn.
    for (const rotation of [0, 30, 89, 90, 91, 160, 180, 200, 271, 359]) {
      const graph = makeGraph({
        a: frame('a', 'Turned', { width: 200, height: 100, rotation }),
      });
      const label = collectContainerLabelsChrome(inputs({ graph }))[0]!;
      expect(label.tangentX).toBeGreaterThanOrEqual(0);
    }
  });

  it('colors an idle label gray (theme default)', () => {
    const graph = makeGraph({ a: frame('a', 'F') });
    const labels = collectContainerLabelsChrome(inputs({ graph }));
    // Wire color is 0xRRGGBBAA straight; the 24-bit default fill widened to opaque.
    expect(labels[0]!.color).toBe(
      ((CONTAINER_LABEL_COLOR_LIGHT << 8) | 0xff) >>> 0,
    );
  });

  it('colors a selected ordinary frame label independently of the selection outline', () => {
    const graph = makeGraph({ a: frame('a', 'F') });
    const labels = collectContainerLabelsChrome(
      inputs({
        graph,
        selectedIds: new Set(['a']),
      }),
    );
    expect(labels[0]!.color).toBe(((0x0273d7 << 8) | 0xff) >>> 0);
  });

  it('colors both frame labels as selected when their section is selected', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('section', {
      transform: { x: 0, y: 0, width: 600, height: 400, rotation: 0 },
    }), id: 'section', name: 'Section' });
    for (const [id, name, x] of [
      ['frame-a', 'Frame A', 50],
      ['frame-b', 'Frame B', 300],
    ] as const) {
      graph.addNode({ ...createNode('frame', {
        transform: { x, y: 100, width: 150, height: 100, rotation: 0 },
      }), id, name }, 'section');
    }
    const selectedIds = new Set(['section']);
    const labels = collectContainerLabelsChrome(inputs({
      graph, selectedIds, hoveredId: 'frame-b',
    }));
    for (const name of ['Section', 'Frame A', 'Frame B']) {
      expect(labels.find((label) => label.text === name)?.color).toBe(
        ((0x0273d7 << 8) | 0xff) >>> 0,
      );
    }
    expect(selectedIds).toEqual(new Set(['section']));
    selectedIds.clear();
    const idle = collectContainerLabelsChrome(inputs({ graph, selectedIds }));
    // An idle section's name reads in its tag's ink; the frames' in label grey.
    const idleColor = (name: string) =>
      name === 'Section' ? SECTION_LABEL_PILL_LIGHT.ink : CONTAINER_LABEL_COLOR_LIGHT;
    expect(idle.every((label) => label.color ===
      ((idleColor(label.text) << 8) | 0xff) >>> 0,
    )).toBe(true);
    selectedIds.add('frame-b');
    const childOnly = collectContainerLabelsChrome(inputs({ graph, selectedIds }));
    expect(childOnly.find((label) => label.text === 'Frame B')?.color).toBe(
      ((0x0273d7 << 8) | 0xff) >>> 0,
    );
    for (const name of ['Section', 'Frame A']) {
      expect(childOnly.find((label) => label.text === name)?.color).toBe(
        ((idleColor(name) << 8) | 0xff) >>> 0,
      );
    }
  });

  it('inherits selected label state through multiple nested sections', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('section', {
      transform: { x: 0, y: 0, width: 600, height: 400, rotation: 0 },
    }), id: 'outer', name: 'Outer' });
    graph.addNode({ ...createNode('section', {
      transform: { x: 50, y: 100, width: 400, height: 200, rotation: 0 },
    }), id: 'inner', name: 'Inner' }, 'outer');
    graph.addNode({ ...createNode('frame', {
      transform: { x: 50, y: 50, width: 150, height: 100, rotation: 0 },
    }), id: 'frame', name: 'Frame' }, 'inner');
    const labels = collectContainerLabelsChrome(inputs({
      graph, selectedIds: new Set(['outer']),
    }));
    expect(labels.map((label) => label.text)).toEqual(['Outer', 'Inner', 'Frame']);
    expect(labels.every((label) => label.color === ((0x0273d7 << 8) | 0xff) >>> 0)).toBe(true);
  });

  it('keeps the component accent for a component set carried by a selected section', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('section', {
      transform: { x: 0, y: 0, width: 600, height: 400, rotation: 0 },
    }), id: 'section', name: 'Section' });
    graph.addNode({ ...createNode('frame', {
      transform: { x: 50, y: 100, width: 200, height: 100, rotation: 0 },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }), id: 'set', name: 'Component set' }, 'section');
    const labels = collectContainerLabelsChrome(inputs({
      graph, selectedIds: new Set(['section']), hoveredId: 'set',
    }));
    expect(labels.find((label) => label.text === 'Component set')?.color).toBe(COMPONENT_SELECTION_COLOR);
  });

  it('uses the component label accent for an instance instead of the ordinary frame color', () => {
    const graph = makeGraph({
      c: frame(
        'c',
        'Component',
        {},
        { componentVariant: { coordinates: {} } as never },
      ),
      i: frame(
        'i',
        'Instance',
        { x: 250 },
        { instance: { componentSetId: 'componentVariant' } as never },
      ),
      f: frame('f', 'Frame', { x: 500 }),
    });
    const labels = collectContainerLabelsChrome(inputs({ graph }));
    const colors = Object.fromEntries(
      labels.map((label) => [label.text, label.color]),
    );
    expect(colors.Component).toBe(COMPONENT_LABEL_COLOR);
    expect(colors.Instance).toBe(COMPONENT_LABEL_COLOR);
    expect(colors.Frame).toBe(
      ((CONTAINER_LABEL_COLOR_LIGHT << 8) | 0xff) >>> 0,
    );
  });

  it.each([
    ['componentVariant', { componentVariant: { coordinates: {} } }],
    ['instance', { instance: { componentSetId: 'componentVariant' } }],
  ] as const)(
    'darkens a %s name on hover and selection',
    (_family, components) => {
      const node = frame('a', 'Component family', {}, components as never);
      const graph = makeGraph({ a: node });

      const idle = collectContainerLabelsChrome(inputs({ graph }));
      const hovered = collectContainerLabelsChrome(
        inputs({ graph, hoveredId: 'a' }),
      );
      const selected = collectContainerLabelsChrome(
        inputs({ graph, selectedIds: new Set(['a']) }),
      );

      expect(idle[0]!.color).toBe(COMPONENT_LABEL_COLOR);
      expect(hovered[0]!.color).toBe(
        ((COMPONENT_SELECTION_COLOR & 0xffffff00) |
          Math.round(CONTAINER_LABEL_HOVER_ALPHA * 255)) >>>
          0,
      );
      expect(selected[0]!.color).toBe(COMPONENT_SELECTION_COLOR);
    },
  );

  it('dims a hovered-but-unselected label to the hover alpha', () => {
    const graph = makeGraph({ a: frame('a', 'F') });
    const labels = collectContainerLabelsChrome(
      inputs({ graph, hoveredId: 'a' }),
    );
    // Color's alpha byte is dimmed to round(CONTAINER_LABEL_HOVER_ALPHA * 255).
    const expectedAlpha = Math.round(CONTAINER_LABEL_HOVER_ALPHA * 255);
    expect(labels[0]!.color & 0xff).toBe(expectedAlpha);
    // The ordinary label accent is distinct from the selection outline.
    expect(labels[0]!.color >>> 8).toBe(0x0273d7);
  });

  it('keeps full alpha for a hovered AND selected label (no dim)', () => {
    const graph = makeGraph({ a: frame('a', 'F') });
    const labels = collectContainerLabelsChrome(
      inputs({ graph, hoveredId: 'a', selectedIds: new Set(['a']) }),
    );
    expect(labels[0]!.color & 0xff).toBe(0xff);
  });

  it('keeps full alpha for an idle (unhovered, unselected) label', () => {
    const graph = makeGraph({ a: frame('a', 'F') });
    const labels = collectContainerLabelsChrome(inputs({ graph }));
    expect(labels[0]!.color & 0xff).toBe(0xff);
  });

  it('truncates the text to the box width with an ellipsis', () => {
    // Box width 40 world px → maxWidth 40 (scale 1). 8px/char → 5 chars fit.
    const graph = makeGraph({
      a: frame('a', 'Very long frame name', { width: 40, height: 30 }),
    });
    const labels = collectContainerLabelsChrome(inputs({ graph }));
    expect(labels[0]!.text.endsWith('…')).toBe(true);
    expect(labels[0]!.text.length).toBeLessThan('Very long frame name'.length);
  });

  it('hides a label whose box cannot fit even the ellipsis', () => {
    const graph = makeGraph({ a: frame('a', 'A', { width: 4, height: 100 }) });
    expect(collectContainerLabelsChrome(inputs({ graph }))).toEqual([]);
  });

  it('drops a smaller label that collides with a larger one placed first', () => {
    // Big frame at (0,0) 200×200; small at (2,0) 50×50 — labels overlap above
    // the same y band. Largest node area wins; the small label is dropped.
    const graph = makeGraph({
      big: frame('big', 'Big frame', { x: 0, y: 0, width: 200, height: 200 }),
      small: frame('small', 'Small', { x: 2, y: 0, width: 50, height: 50 }),
    });
    const labels = collectContainerLabelsChrome(inputs({ graph }));
    const texts = labels.map((l) => l.text);
    expect(texts).toContain('Big frame');
    expect(texts).not.toContain('Small');
  });
});

describe('section name tag on the wire', () => {
  it('carries the theme tag for a section and none for a frame', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('section', {
      transform: { x: 0, y: 0, width: 600, height: 400, rotation: 0 },
    }), id: 'section', name: 'Section' });
    graph.addNode({ ...createNode('frame', {
      transform: { x: 700, y: 0, width: 150, height: 100, rotation: 0 },
    }), id: 'frame', name: 'Frame' });
    for (const [theme, tag] of [
      ['light', SECTION_LABEL_PILL_LIGHT],
      ['dark', SECTION_LABEL_PILL_DARK],
    ] as const) {
      const labels = collectContainerLabelsChrome(inputs({ graph, theme }));
      expect(labels.find((label) => label.text === 'Section')?.pill).toMatchObject({
        background: tag.background,
        border: tag.border,
      });
      expect(labels.find((label) => label.text === 'Frame')?.pill).toBeUndefined();
    }
  });
});
