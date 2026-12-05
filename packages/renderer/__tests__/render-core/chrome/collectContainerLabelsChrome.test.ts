import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { collectContainerLabelsChrome } from '../../../src/render-core/chrome/collectContainerLabelsChrome';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { PresenceProvider } from '../../../src/core/PresenceProvider';
import {
  CONTAINER_LABEL_COLOR_LIGHT,
  SECTION_LABEL_PILL_DARK,
  SECTION_LABEL_PILL_LIGHT,
  CONTAINER_LABEL_GAP_PX,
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
    measure,
    ...over,
  };
}

describe('collectContainerLabelsChrome', () => {
  it('places each eligible frame’s name on the visual top edge and skips primitives', () => {
    const rectangle = {
      ...createNode('rect', {
        transform: { x: 800, y: 0, width: 50, height: 50, rotation: 0 },
      }),
      id: 'rectangle',
      name: 'Primitive',
    };
    const graph = makeGraph({
      home: frame('home', 'Home', { x: 10, y: 20, width: 200, height: 80 }),
      settings: frame('settings', 'Settings', {
        x: 400,
        width: 300,
        height: 150,
      }),
      rectangle,
    });

    const labels = collectContainerLabelsChrome(inputs({ graph }));
    expect(labels.map(({ text }) => text).sort()).toEqual(['Home', 'Settings']);
    expect(labels.find(({ text }) => text === 'Home')).toMatchObject({
      anchorX: 10,
      anchorY: 20,
      tangentX: 1,
      tangentY: 0,
      normalX: 0,
      normalY: -1,
      gapPx: CONTAINER_LABEL_GAP_PX,
      align: 'start',
    });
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

  it('ellipsizes long names and omits the label where even the ellipsis does not fit', () => {
    const fullName = 'Very long frame name';
    const graph = makeGraph({
      long: frame('long', fullName, { width: 40, height: 30 }),
      tiny: frame('tiny', 'A', { x: 200, width: 4, height: 100 }),
    });
    const labels = collectContainerLabelsChrome(inputs({ graph }));
    expect(labels).toHaveLength(1);
    expect(labels[0]!.text.endsWith('…')).toBe(true);
    expect(labels[0]!.text.length).toBeLessThan(fullName.length);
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
