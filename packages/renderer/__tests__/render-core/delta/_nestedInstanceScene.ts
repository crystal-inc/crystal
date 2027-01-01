import { solidFill, type Stroke } from '@repo/paint';
import { perSideValue } from '@repo/shared';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import {
  setPlainTextOnYFragment,
  type BaseNode,
  type SubPath,
} from '@repo/engine/nodes';
import {
  componentLayerId,
  InstanceTreeMemo,
  LocalScene,
  normalizeInstancePropertyOverrides,
  resolveInstanceTree,
  type ComponentIndexChange,
  type ComponentIndexChangeSource,
  type ComponentIndexReader,
  type InstancePropertyOverride,
  type ResolveInstanceTreeResult,
  type SceneGraph,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { borderContourFor } from '../../../src/render-core/delta/geometryWire';
import { FILL_RULES } from '../../../src/render-core/generated/deltaLayoutV2';
import { applyDeltaV2ToPool, DecodedPoolV2 } from './_deltaDecodeV2';
import { paintedOccurrence, paintedText } from './_paintedOccurrence';

export const PAGE = 'page';

/** One component index over several pages, as a document keeps it. */
function pagesIndex(
  pages: Readonly<Record<string, SceneGraph>>,
): ComponentIndexReader &
  ComponentIndexChangeSource & {
    announce(change: ComponentIndexChange): void;
  } {
  const listeners = new Set<(change: ComponentIndexChange) => void>();
  const readers = Object.entries(pages).map(
    ([pageId, graph]) =>
      [pageId, createTestComponentIndex(graph, pageId)] as const,
  );
  const on = (pageId: string) =>
    readers.find(([candidate]) => candidate === pageId)?.[1];
  return {
    resolveComponentSet: ({ nodeId }) => {
      for (const [pageId, reader] of readers) {
        const found = reader.resolveComponentSet({ pageId, nodeId });
        if (found) return found;
      }
      return undefined;
    },
    getComponentSet: (address) => on(address.pageId)?.getComponentSet(address),
    getVariant: (address) => on(address.pageId)?.getVariant(address),
    getVariantLayer: (address) => on(address.pageId)?.getVariantLayer(address),
    getInstances: ({ nodeId }) =>
      readers.flatMap(([pageId, reader]) => [
        ...reader.getInstances({ pageId, nodeId }),
      ]),
    getEnclosingComponentSets: (instances) =>
      readers.flatMap(([, reader]) => [
        ...reader.getEnclosingComponentSets!(instances),
      ]),
    subscribeComponentIndex: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    announce: (change) => listeners.forEach((listener) => listener(change)),
  };
}

export function instanceOverride(
  path: string,
  property: object,
  value: unknown,
): InstancePropertyOverride {
  return {
    layerPath: path === '' ? [] : path.split('/').map(componentLayerId),
    property,
    value: { kind: 'value', value },
  } as InstancePropertyOverride;
}

export const field = (component: string, ...path: string[]) => ({
  kind: 'component-field',
  component,
  path,
});

export const fill = (r: number) => ({
  ...solidFill({ r, g: 0, b: 0, a: 1 }),
  referenceId: 'paint',
});

const border = {
  paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
  weight: perSideValue({ top: 0, right: 0, bottom: 2, left: 0 }),
  position: 'inside',
  cap: 'butt',
  dashPattern: [],
  visible: true,
  opacity: 1,
  blendMode: 'normal',
  referenceId: 'border',
} as unknown as Stroke;

const square = (size: number): SubPath => ({
  closed: true,
  vertices: [
    [0, 0],
    [size, 0],
    [size, size],
    [0, size],
  ].map(([x, y]) => ({
    x: x!,
    y: y!,
    handleIn: null,
    handleOut: null,
    vertexType: 'straight',
  })),
});

const layer = (id: string) => ({
  componentLayer: { id: componentLayerId(id) },
});
const flexItem = (
  horizontal: 'fill' | 'fixed',
  participation: 'flow' | 'absolute' = 'flow',
) => ({
  ...DEFAULT_FLEX_ITEM_LAYOUT,
  sizing: { horizontal, vertical: 'fixed' as const },
  participation,
});
const rowLayout = (gap: number) => ({
  clipContent: false,
  flexLayout: {
    ...DEFAULT_FLEX_LAYOUT,
    direction: 'horizontal' as const,
    padding: { top: 0, right: 0, bottom: 0, left: 0 },
    sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
    alignment: { horizontal: 'start' as const, vertical: 'start' as const },
    distribution: { mode: 'packed' as const, gap },
  },
});

export interface NestedInstanceScene {
  readonly graph: SceneGraph;
  readonly components: ComponentIndexReader;
  readonly graphOf: (id: string) => SceneGraph;
  readonly keep: (
    instanceId: string,
    overrides: readonly InstancePropertyOverride[],
  ) => void;
  readonly serializer: DeltaSerializerV2;
  /** Tell the serializer that `id` was edited; the ids its page reports. */
  readonly edited: (id: string) => ReadonlySet<string>;
}

/**
 * `root` shows `board`, which holds `card`, which holds `leaf`. The leaf has two
 * variants with the same layers: a fixed `dot` with a bottom border, a `word`,
 * a `bar` that fills what is left and a `badge`, a path placed freely. `pages`
 * puts a component on a page of its own.
 */
export function nestedInstanceScene(
  pages: Partial<Record<'leaf' | 'card' | 'board', string>> = {},
): NestedInstanceScene {
  const graphs: Record<string, SceneGraph> = {
    [PAGE]: createStandaloneSceneGraph(),
  };
  const ownerOf = new Map<
    string,
    { graph: SceneGraph; pageId: string; component: string | null }
  >();
  const add = (
    component: 'leaf' | 'card' | 'board' | null,
    node: BaseNode,
    id: string,
    parentId: string | null = null,
  ) => {
    const pageId = (component && pages[component]) ?? PAGE;
    const graph = (graphs[pageId] ??= createStandaloneSceneGraph());
    node.id = id;
    graph.addNode(node, parentId);
    ownerOf.set(id, { graph, pageId, component });
  };
  const variant = (
    component: 'leaf' | 'card' | 'board',
    id: string,
    width: number,
    gap: number,
  ) =>
    add(
      component,
      createTestNode('frame', {
        componentVariant: { coordinates: {} },
        transform: { width, height: 20 },
        children: rowLayout(gap),
      }),
      id,
      `${component}Set`,
    );
  const set = (component: 'leaf' | 'card' | 'board', definitions: object[]) =>
    add(
      component,
      createTestNode('frame', {
        // Clear of the instance, which stands at the page origin.
        transform: { x: 0, y: 1000, width: 200, height: 40 },
        componentSet: {
          defaultVariantId: `${component}Variant`,
          variantAxes: [],
        },
        componentPropertyDefs: { definitions: definitions as never },
      }),
      `${component}Set`,
    );
  const place = (
    component: 'leaf' | 'card' | 'board',
    holder: 'leaf' | 'card' | 'board' | null,
    id: string,
    parentId: string | null,
    width: number,
  ) =>
    add(
      holder,
      createTestNode('frame', {
        ...(holder === null ? {} : layer(id)),
        layoutChild: flexItem(holder === 'card' ? 'fill' : 'fixed'),
        transform: { x: 0, y: 0, width, height: 20 },
        instance: {
          componentSetId: `${component}Set`,
          variantId: `${component}Variant`,
        },
        instanceOverrides: { properties: [] },
      }),
      id,
      parentId,
    );

  set('leaf', [
    { id: 'label', name: 'Label', type: 'text', defaultValue: 'Label' },
    { id: 'show', name: 'Show', type: 'boolean', defaultValue: true },
  ]);
  for (const [variantId, suffix, width] of [
    ['leafVariant', '', 100],
    ['leafWide', 'Wide', 160],
  ] as const) {
    variant('leaf', variantId, width, 4);
    add(
      'leaf',
      createTestNode('rect', {
        ...layer('dot'),
        layoutChild: flexItem('fixed'),
        transform: { width: 10, height: 10 },
        fills: { fills: [fill(1)] },
        strokes: { strokes: [border] },
        componentPropertyRefs: { visible: 'show' },
      }),
      `dot${suffix}`,
      variantId,
    );
    const word = createTestNode('text', {
      ...layer('word'),
      layoutChild: flexItem('fixed'),
      transform: { x: 14, width: 30, height: 10 },
      fills: { fills: [fill(1)] },
      componentPropertyRefs: { characters: 'label' },
    });
    setPlainTextOnYFragment(word.components.text!.doc, 'Label');
    add('leaf', word, `word${suffix}`, variantId);
    add(
      'leaf',
      createTestNode('rect', {
        ...layer('bar'),
        layoutChild: flexItem('fill'),
        transform: { x: 48, width: width - 48, height: 10 },
        fills: { fills: [fill(1)] },
      }),
      `bar${suffix}`,
      variantId,
    );
    add(
      'leaf',
      createTestNode('path', {
        ...layer('badge'),
        layoutChild: flexItem('fixed', 'absolute'),
        transform: { x: 60, y: 13, width: 6, height: 6 },
        fills: { fills: [fill(1)] },
        path: { subPaths: [square(6)], fillRule: 'nonzero' },
        strokes: { strokes: [] },
      }),
      `badge${suffix}`,
      variantId,
    );
  }
  set('card', []);
  variant('card', 'cardVariant', 100, 0);
  place('leaf', 'card', 'leaf', 'cardVariant', 100);
  set('board', []);
  variant('board', 'boardVariant', 100, 0);
  place('card', 'board', 'card', 'boardVariant', 100);
  place('board', null, 'root', null, 100);

  const graph = graphs[PAGE]!;
  const components = pagesIndex(graphs);
  const serializer = new DeltaSerializerV2(graph, new LocalScene(graph), {
    pageId: PAGE,
    components,
    memo: new InstanceTreeMemo<ResolveInstanceTreeResult>().pass(),
  });
  const graphOf = (id: string) => ownerOf.get(id)!.graph;
  return {
    graph,
    components,
    graphOf,
    serializer,
    edited: (id) => {
      const { pageId, component } = ownerOf.get(id)!;
      if (component !== null)
        components.announce({
          pageId,
          nodeIds: new Set([id]),
          componentSetIds: new Set([`${component}Set`]),
        });
      return new Set(pageId === PAGE ? [id] : []);
    },
    keep: (instanceId, overrides) =>
      graphOf(instanceId).updateComponent(instanceId, 'instanceOverrides', {
        properties: normalizeInstancePropertyOverrides(overrides),
      }),
  };
}

/** One layer as both sides are read: a nested instance's variant by its box. */
interface ComparedLayer {
  readonly path: string;
  readonly box: readonly number[];
  readonly visible?: boolean;
  readonly opacity?: number;
  readonly red?: number;
  readonly text?: string;
  readonly border?: readonly (readonly number[])[][];
  readonly outline?: {
    readonly fillRule: number;
    readonly contour?: readonly (readonly number[])[][];
  };
}

const red = (fills: { paint: object }[] | undefined) => {
  const paint = fills?.[0]?.paint as
    { rgba?: number; color?: { r: number } } | undefined;
  return paint?.rgba === undefined
    ? paint?.color && Math.round(paint.color.r * 255)
    : paint.rgba >>> 24;
};
const box = (x: number, y: number, width: number, height: number) =>
  [x, y, width, height].map((value) => Math.fround(value) + 0);

/** What the tree says each layer of `root` shows, keyed as the painter meets it. */
export function shownLayers({
  graph,
  components,
  serializer,
}: NestedInstanceScene): ComparedLayer[] {
  const tree = resolveInstanceTree({
    pageId: PAGE,
    graph,
    components,
    instanceId: 'root',
  })!;
  const id = (nodeId: string) => serializer.internedId(nodeId)!;
  const rootVariant = tree.root.node.components.instance!.variantId;
  const inside = new Map<number, { path: number[]; visible: boolean }>([
    [
      0,
      {
        path: [id('root'), id(rootVariant)],
        visible: tree.root.node.components.appearance.visible,
      },
    ],
  ]);
  const shown: ComparedLayer[] = [
    variantBox(inside.get(0)!.path, tree.root.node.components.transform),
  ];
  for (const layer of tree.layers) {
    const { components: node } = layer.node;
    const parent = inside.get(layer.occurrenceParentKey)!;
    const path = [...parent.path, id(layer.sourceNode.id)];
    const visible = parent.visible && node.appearance.visible;
    const { x, y, width, height } = node.transform;
    const stroke = node.strokes?.strokes[0];
    shown.push({
      path: path.join('/'),
      box: box(x, y, width, height),
      visible,
      opacity: Math.fround(node.appearance.opacity),
      red: red(node.fills?.fills),
      text: node.text && plainText(layer.node),
      border: stroke && contour(borderContourFor(layer.node, stroke)),
      outline: node.path && {
        fillRule: FILL_RULES[node.path.fillRule],
        contour: contour(node.path.subPaths),
      },
    });
    const variantId = layer.activeVariant?.id;
    if (variantId === undefined)
      inside.set(layer.occurrenceKey, { path, visible });
    else {
      const below = [...path, id(variantId)];
      inside.set(layer.occurrenceKey, { path: below, visible });
      shown.push(variantBox(below, node.transform));
    }
  }
  return shown.sort(byPath);
}

/** Where the tree puts every visible, filled layer of `root` on the page. */
export function shownRects({
  graph,
  components,
}: NestedInstanceScene): readonly {
  readonly name: string;
  readonly red: number;
  readonly box: readonly number[];
}[] {
  const tree = resolveInstanceTree({
    pageId: PAGE,
    graph,
    components,
    instanceId: 'root',
  })!;
  return tree.layers.flatMap(({ node, worldAffine }) => {
    const { transform, appearance, fills, text, instance } = node.components;
    if (!appearance.visible || !fills || text || instance) return [];
    return {
      name: node.name,
      red: red(fills.fills)!,
      box: [worldAffine.tx, worldAffine.ty, transform.width, transform.height],
    };
  });
}

/** The same reading of what the painter draws for `root`. */
export function paintedLayers(
  { serializer }: NestedInstanceScene,
  pool: DecodedPoolV2,
): ComparedLayer[] {
  return paintedOccurrence(pool, serializer.internedId('root')!)
    .slice(1)
    .map((shape) => {
      const path = shape.place.join('/');
      const parent = pool.get(shape.place.at(-2)!)!;
      if (parent.kind === 'instance')
        return variantBox([...shape.place], {
          width: shape.w,
          height: shape.h,
        });
      const stroke = shape.strokes[0];
      return {
        path,
        box: box(shape.x, shape.y, shape.w, shape.h),
        visible: shape.visible,
        opacity: shape.opacity,
        red: red(shape.fills),
        text: paintedText(shape),
        border: stroke && contour(stroke.border?.subPaths),
        outline: shape.path
          ? {
              fillRule: shape.path.fillRule,
              contour: contour(shape.path.subPaths),
            }
          : undefined,
      };
    })
    .sort(byPath);
}

function variantBox(
  path: number[],
  { width, height }: { width: number; height: number },
): ComparedLayer {
  return { path: path.join('/'), box: box(0, 0, width, height) };
}

function plainText(node: BaseNode): string {
  return node.components
    .text!.doc.toArray()
    .map((paragraph) =>
      (paragraph as import('yjs').XmlElement)
        .toArray()
        .map((run) =>
          (run as import('yjs').XmlText)
            .toDelta()
            .map(({ insert }: { insert: string }) => insert)
            .join(''),
        )
        .join(''),
    )
    .join('\n');
}

const contour = (
  subPaths:
    readonly { vertices: readonly { x: number; y: number }[] }[] | undefined,
) =>
  subPaths?.map(({ vertices }) =>
    vertices.map(({ x, y }) => [Math.fround(x) + 0, Math.fround(y) + 0]),
  );
const byPath = (a: { path: string }, b: { path: string }) =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

export function sentPool(
  { serializer }: NestedInstanceScene,
  pool = new DecodedPoolV2(),
  changed?: ReadonlySet<string>,
): DecodedPoolV2 {
  applyDeltaV2ToPool(
    pool,
    changed
      ? serializer.serializeIncremental(changed)
      : serializer.serializeBulk(),
  );
  return pool;
}
