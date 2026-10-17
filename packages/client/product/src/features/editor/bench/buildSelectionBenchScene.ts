import {
  buildTextDocFragment,
  createInstanceNode,
  createNode,
  type BaseNode,
  type CreateNodeInit,
  type NodeType,
} from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import type { SceneGraph } from '@repo/engine/scene';
import { solidFill } from '@repo/paint';

export type SelectionBenchProfile =
  | 'mixed'
  | 'plain'
  | 'auto-layout'
  | 'instances';
export interface SelectionBenchSelection {
  readonly allSelectionIds: readonly string[];
  readonly smallSelectionIds: readonly string[];
}

interface SceneWriter {
  readonly prefix: string;
  readonly roots: string[];
  readonly used: () => number;
  add(
    type: NodeType,
    key: string,
    init: CreateNodeInit,
    parentId?: string,
  ): BaseNode;
  place(node: BaseNode, key: string, parentId?: string): BaseNode;
}

function writer(
  graph: SceneGraph,
  profile: SelectionBenchProfile,
  count: number,
): SceneWriter {
  const prefix = `selection-${profile}-${count}`;
  const roots: string[] = [];
  let used = 0;
  const place = (node: BaseNode, key: string, parentId?: string): BaseNode => {
    node.id = `${prefix}-${key}`;
    node.name = key;
    graph.addNode(node, parentId);
    if (!parentId) roots.push(node.id);
    used++;
    return node;
  };
  return {
    prefix,
    roots,
    used: () => used,
    place,
    add: (type, key, init, parentId) =>
      place(createNode(type, init), key, parentId),
  };
}

function box(x: number, y: number, width = 40, height = 30) {
  return { x, y, width, height, rotation: 0 };
}

function appendLayout(
  w: SceneWriter,
  key: string,
  x: number,
  y: number,
  direction: 'horizontal' | 'vertical',
  childCount = 3,
): string {
  const frame = w.add('frame', `${key}-frame`, {
    transform: box(x, y, 170, 140),
    children: {
      clipContent: true,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction,
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        distribution: { mode: 'packed', gap: 10 },
        padding: { top: 20, right: 20, bottom: 20, left: 20 },
      },
    },
  });
  let first = '';
  for (let i = 0; i < childCount; i++) {
    // Intentionally unsettled: the real geometry system must position these.
    const child = w.add(
      'rect',
      `${key}-child-${i}`,
      { transform: box(90, 90, 35, 25) },
      frame.id,
    );
    if (i === 0) first = child.id;
  }
  return first;
}

function appendDefinition(w: SceneWriter, graph: SceneGraph) {
  const set = w.add('frame', 'component-set', {
    transform: box(-2500, -2500, 120, 100),
    children: {},
  });
  const variant = w.add(
    'frame',
    'variant',
    {
      transform: box(0, 0, 100, 80),
      children: {},
      componentVariant: { coordinates: {} },
    },
    set.id,
  );
  w.add(
    'rect',
    'variant-shape',
    { transform: box(10, 10, 70, 50) },
    variant.id,
  );
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: variant.id,
    variantAxes: [],
  });
  return { setId: set.id, variantId: variant.id };
}

function appendInstance(
  w: SceneWriter,
  key: string,
  x: number,
  y: number,
  definition: { setId: string; variantId: string },
): string {
  return w.place(
    createInstanceNode({
      transform: box(x, y, 100, 80),
      componentSetId: definition.setId,
      variantId: definition.variantId,
    }),
    key,
  ).id;
}

function appendMixed(
  w: SceneWriter,
  key: string,
  x: number,
  y: number,
  definition: { setId: string; variantId: string },
  nodeBudget: number,
): readonly string[] {
  const first = w.add('rect', `${key}-plain`, {
    transform: box(x + 20, y + 20),
  });
  const ellipse = w.add('ellipse', `${key}-ellipse`, {
    transform: box(x + 90, y + 20, 40, 40),
  });
  const text = w.add('text', `${key}-text`, {
    transform: box(x + 160, y + 20, 80, 40),
    text: {
      autoResize: 'fixed',
      verticalAlign: 'top',
      textTruncation: 'none',
      maxLines: null,
      leadingTrim: 'none',
      hangingPunctuation: false,
      hangingList: false,
      doc: buildTextDocFragment([
        { runs: [{ text: `Selection ${key}`, marks: [] }] },
      ]),
    },
  });
  const free = w.add('frame', `${key}-free-frame`, {
    transform: box(x + 20, y + 100, 160, 120),
    children: { clipContent: true },
  });
  const freeChild = w.add(
    'rect',
    `${key}-free-child-0`,
    { transform: box(15, 15, 35, 25) },
    free.id,
  );
  w.add(
    'ellipse',
    `${key}-free-child-1`,
    { transform: box(80, 60, 35, 35) },
    free.id,
  );
  const autoChild = appendLayout(
    w,
    `${key}-horizontal`,
    x + 210,
    y + 100,
    'horizontal',
  );
  appendLayout(w, `${key}-vertical`, x + 20, y + 250, 'vertical', 2);
  appendInstance(w, `${key}-instance`, x + 230, y + 280, definition);
  w.add('rect', `${key}-effect`, {
    transform: box(x + 260, y + 20),
    fills: { fills: [solidFill({ r: 0.2, g: 0.5, b: 0.8, a: 1 })] },
    effects: {
      effects: [
        {
          type: 'dropShadow',
          visible: true,
          color: { r: 0, g: 0, b: 0, a: 0.3 },
          offset: { x: 0, y: 3 },
          radius: 6,
          spread: 0,
        },
      ],
    },
  });
  const image = w.add('image', `${key}-image`, {
    transform: box(x + 210, y + 210, 60, 35),
    image: {
      src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMwSjnxHwAEiAJeVQbffQAAAABJRU5ErkJggg==',
      fit: 'cover',
    },
  });
  const group = w.add('group', `${key}-group`, {
    transform: box(x + 210, y + 350, 40, 30),
  });
  w.add('rect', `${key}-group-child`, { transform: box(0, 0) }, group.id);
  w.add('polygon', `${key}-polygon`, {
    transform: box(x + 310, y + 100),
    radialShape: { pointCount: 6 },
  });
  w.add('star', `${key}-star`, {
    transform: box(x + 310, y + 150),
    radialShape: { pointCount: 5, innerRatio: 0.5 },
  });
  for (const type of ['line', 'arrow'] as const) {
    w.add(type, `${key}-${type}`, {
      transform: box(x + 310, y + (type === 'line' ? 200 : 250)),
      points: {
        points: [
          [0, 0],
          [40, 30],
        ],
      },
    });
  }
  const path = w.add('path', `${key}-path`, {
    transform: box(x + 310, y + 300),
    path: {
      fillRule: 'nonzero',
      subPaths: [
        {
          closed: true,
          vertices: [
            [0, 0],
            [40, 0],
            [20, 30],
          ].map(([vx, vy]) => ({
            x: vx!,
            y: vy!,
            handleIn: null,
            handleOut: null,
            vertexType: 'straight',
          })),
        },
      ],
    },
  });
  // Per 100 actual nodes, including container children and the instance frame.
  const extraCounts = {
    frame: 18,
    rect: 13,
    text: 19,
    ellipse: 8,
    path: 9,
    image: 6,
    line: 4,
  } as const;
  let extra = 0;
  for (const [type, count] of Object.entries(extraCounts)) {
    for (let i = 0; i < count && w.used() < nodeBudget; i++) {
      const transform = box(
        x + 420 + (extra % 10) * 50,
        y + Math.floor(extra / 10) * 45,
      );
      const keyExtra = `${key}-extra-${type}-${i}`;
      switch (type) {
        case 'text':
          w.add('text', keyExtra, {
            transform,
            text: {
              ...text.components.text!,
              doc: buildTextDocFragment([
                { runs: [{ text: `Text ${i}`, marks: [] }] },
              ]),
            },
          });
          break;
        case 'path':
          w.add('path', keyExtra, { transform, path: path.components.path! });
          break;
        case 'image':
          w.add('image', keyExtra, {
            transform,
            image: image.components.image!,
          });
          break;
        case 'line':
          w.add('line', keyExtra, {
            transform,
            points: {
              points: [
                [0, 0],
                [40, 30],
              ],
            },
          });
          break;
        case 'frame':
        case 'rect':
        case 'ellipse':
          w.add(type, keyExtra, { transform });
          break;
      }
      extra++;
    }
  }
  return [first.id, ellipse.id, text.id, freeChild.id, autoChild];
}

/** Exact actual-node budgets and stable identities on deterministic grids.
 * Component definitions are deliberately outside both scripted marquee regions.
 * Small: mixed reaches (255,155), other profiles (55,55), from (-25,-25). Full: (-625,-625)..(29000,19000).
 */
export function buildSelectionBenchScene(
  graph: SceneGraph,
  profile: SelectionBenchProfile,
  nodeCount: number,
): SelectionBenchSelection {
  if (!Number.isSafeInteger(nodeCount) || nodeCount < 4)
    throw new Error('Selection scene requires at least 4 nodes');
  if (profile === 'auto-layout' && nodeCount % 4 !== 0)
    throw new Error('Auto Layout node count must be a multiple of 4');
  const w = writer(graph, profile, nodeCount);
  let first: readonly string[] = [];
  let definition: { setId: string; variantId: string } | undefined;
  graph.batchUpdate(() => {
    if (profile === 'mixed' || profile === 'instances')
      definition = appendDefinition(w, graph);
    for (let tile = 0; w.used() < nodeCount; tile++) {
      const columns = profile === 'mixed' ? 20 : 40;
      const x = (tile % columns) * (profile === 'mixed' ? 1000 : 400),
        y = Math.floor(tile / columns) * 400;
      const key = `tile-${tile.toString().padStart(4, '0')}`;
      let selected: readonly string[];
      if (profile === 'mixed' && nodeCount - w.used() >= 23 && definition)
        selected = appendMixed(w, key, x, y, definition, nodeCount);
      else if (profile === 'auto-layout')
        selected = [
          appendLayout(
            w,
            key,
            x,
            y,
            tile % 2 === 0 ? 'horizontal' : 'vertical',
          ),
        ];
      else if (profile === 'instances' && definition)
        selected = [
          appendInstance(w, `${key}-instance`, x + 20, y + 20, definition),
        ];
      else
        selected = [
          w.add('rect', `${key}-plain`, {
            transform: box(x + 20, y + 20),
          }).id,
        ];
      if (tile === 0) first = selected;
    }
  });
  return {
    allSelectionIds: w.roots.filter((id) => id !== definition?.setId),
    smallSelectionIds: first,
  };
}
