import { describe, expect, it, vi } from 'vitest';
import type * as Y from 'yjs';
import { createDefaultStroke } from '@repo/paint';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import {
  readPlainText,
  setPlainTextOnYFragment,
  type BaseNode,
} from '../../src/nodes';
import {
  componentLayerId,
  createInstanceTreeWorkBudget,
  InstanceTreeMemo,
  resolveInstanceTreeResult,
  type ComponentIndexReader,
  type ResolveInstanceTreeInput,
  type ResolveInstanceTreeResult,
  type SceneGraphLike,
} from '../../src/scene';
import type { SceneGraph } from '../../src/scene/SceneGraph';
import { recordInstanceTreeReads } from '../../src/scene/instanceTreeMemo';
import { TextBodyStore } from '../../src/scene/textBodyStore';
import { builtTextBody, rebuildShadow } from '../../src/scene/shadow';

const PAGE = 'page';

function fixture() {
  const graph = createStandaloneSceneGraph() as SceneGraph;
  const add = (node: BaseNode, id: string, parentId: string | null = null) => {
    node.id = id;
    graph.addNode(node, parentId);
  };
  add(
    createTestNode('frame', {
      transform: { x: 500, y: 0, width: 120, height: 60, rotation: 0 },
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    'set',
  );
  add(
    createTestNode('frame', {
      transform: { x: 0, y: 0, width: 120, height: 60, rotation: 0 },
      componentVariant: { coordinates: {} },
    }),
    'variant',
    'set',
  );
  add(
    createTestNode('rect', {
      transform: { x: 10, y: 10, width: 40, height: 20, rotation: 0 },
      componentLayer: { id: componentLayerId('body') },
    }),
    'body',
    'variant',
  );
  const label = createTestNode('text', {
    transform: { x: 60, y: 10, width: 40, height: 20, rotation: 0 },
    componentLayer: { id: componentLayerId('label') },
  });
  setPlainTextOnYFragment(label.components.text!.doc, 'Base');
  add(label, 'label', 'variant');
  add(
    createTestNode('frame', {
      transform: { x: 0, y: 200, width: 120, height: 60, rotation: 0 },
      instance: { componentSetId: 'set', variantId: 'variant' },
      instanceOverrides: {
        properties: [
          {
            layerPath: [componentLayerId('label')],
            property: { kind: 'text-field', field: 'fontSize' },
            value: { kind: 'value', value: 24 },
          },
        ],
      },
    }),
    'instance',
  );
  const components = (scene: SceneGraphLike): ComponentIndexReader => ({
    resolveComponentSet: ({ pageId, nodeId }) => {
      const node = pageId === PAGE ? scene.getNode(nodeId) : undefined;
      return node?.components.componentSet
        ? { address: { pageId, nodeId }, node, scene }
        : undefined;
    },
    getComponentSet: ({ nodeId }) => scene.getNode(nodeId),
    getVariant: ({ variantId }) => scene.getNode(variantId),
    getVariantLayer: ({ layerPath }) =>
      scene.getNode(
        layerPath[0] === componentLayerId('label') ? 'label' : 'body',
      ),
    getInstances: () => [{ pageId: PAGE, nodeId: 'instance' }],
  });
  return { graph, components };
}

function resolve(
  graph: SceneGraphLike,
  components: ComponentIndexReader,
  memo?: InstanceTreeMemo,
  limit?: number,
  read: Partial<ResolveInstanceTreeInput> = {},
) {
  const workBudget =
    limit === undefined ? undefined : createInstanceTreeWorkBudget(limit);
  const result = resolveInstanceTreeResult({
    pageId: PAGE,
    graph,
    components,
    instanceId: 'instance',
    memo: memo?.pass(),
    workBudget,
    ...read,
  });
  return { result, remaining: workBudget?.remaining };
}

function layerWidth(result: ResolveInstanceTreeResult, layer: string): number {
  if (result.status !== 'resolved') throw new Error('unresolved');
  return result.tree.layers.find(
    ({ layerPath }) => layerPath[0] === componentLayerId(layer),
  )!.node.components.transform.width;
}

/** A view that hands out a fresh copy of every node, unchanged. */
function copyingView(graph: SceneGraph): SceneGraphLike {
  return new Proxy(graph, {
    get(target, property) {
      if (property === 'getNode')
        return (id: string) => {
          const node = target.getNode(id);
          return node && { ...node };
        };
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/** A view that shows the body at another width, as a preview does. */
function viewWithBodyWidth(graph: SceneGraph, width: number): SceneGraphLike {
  return new Proxy(graph, {
    get(target, property) {
      if (property === 'getNode')
        return (id: string) => {
          const node = target.getNode(id);
          if (node === undefined || id !== 'body') return node;
          const { components } = node;
          const transform = { ...components.transform, width };
          return { ...node, components: { ...components, transform } };
        };
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

const NOTE = { pageId: PAGE, componentSetId: 'set', variantId: 'note' };
const NO_LAYERS = { occurrence: { layers: [] }, charged: 0, peak: 0 };

describe('InstanceTreeMemo', () => {
  it('answers a repeated read with the remembered tree', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo();
    const first = resolve(graph, components(graph), memo).result;
    expect(first.status).toBe('resolved');
    expect(resolve(graph, components(graph), memo).result).toBe(first);
  });

  it('counts the reads no remembered tree answered', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo();
    expect(memo.misses).toBe(0);
    resolve(graph, components(graph), memo);
    resolve(graph, components(graph), memo);
    expect(memo.misses).toBe(1);
    graph.updateComponent('body', 'transform', { width: 70 });
    resolve(graph, components(graph), memo);
    expect(memo.misses).toBe(2);
  });

  it('serves another view that reads the same values', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo();
    const first = resolve(graph, components(graph), memo).result;
    const view = copyingView(graph);
    expect(resolve(view, components(view), memo).result).toBe(first);
  });

  it('lays out only what changed while a gesture previews over the document', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo();
    const widths = [50, 60, 70, 80, 90];
    for (const width of widths) {
      // One reader stays with the document, the other one sees the preview.
      const document = resolve(graph, components(graph), memo).result;
      expect(layerWidth(document, 'body')).toBe(40);
      const preview = viewWithBodyWidth(graph, width);
      const shown = resolve(preview, components(preview), memo).result;
      expect(layerWidth(shown, 'body')).toBe(width);
    }
    expect(memo.misses).toBe(1 + widths.length);
  });

  it('keeps the tree when only the set moved on the canvas', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo();
    const first = resolve(graph, components(graph), memo).result;
    graph.updateComponent('set', 'transform', { x: 900 });
    expect(resolve(graph, components(graph), memo).result).toBe(first);
  });

  it('walks again when a source layer changed, and matches a fresh walk', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo();
    const first = resolve(graph, components(graph), memo).result;
    graph.updateComponent('body', 'transform', { width: 70 });
    const next = resolve(graph, components(graph), memo).result;
    expect(next).not.toBe(first);
    expect(next).toEqual(resolve(graph, components(graph)).result);
  });

  it('walks again when a source text body was edited in place', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo();
    const labelText = (result: ResolveInstanceTreeResult) => {
      if (result.status !== 'resolved') throw new Error('unresolved');
      const layer = result.tree.layers.find(
        ({ layerPath }) => layerPath[0] === componentLayerId('label'),
      );
      return readPlainText(layer!.node.components.text!.doc);
    };
    expect(labelText(resolve(graph, components(graph), memo).result)).toBe(
      'Base',
    );
    graph.editTextBody('label', (body) => body.setPlainText('Edited'));
    expect(labelText(resolve(graph, components(graph), memo).result)).toBe(
      'Edited',
    );
  });

  it('lays out again when a text its projection measured was edited in place', () => {
    const { graph, components } = fixture();
    graph.updateComponent('instance', 'instanceOverrides', { properties: [] });
    const memo = new InstanceTreeMemo();
    // The size of a text follows its content, as a hug text's does.
    const projectLayoutNode = (node: BaseNode): BaseNode =>
      node.components.text === undefined
        ? node
        : {
            ...node,
            components: {
              ...node.components,
              transform: {
                ...node.components.transform,
                width: readPlainText(node.components.text.doc).length,
              },
            },
          };
    const labelWidth = () =>
      layerWidth(
        resolve(graph, components(graph), memo, undefined, {
          projectLayoutNode,
        }).result,
        'label',
      );
    expect(labelWidth()).toBe('Base'.length);
    graph.editTextBody('label', (body) => body.setPlainText('Longer label'));
    expect(labelWidth()).toBe('Longer label'.length);
  });

  it('keeps local work remembered across scans wider than the memo', () => {
    const { graph, components } = fixture();
    const ids = Array.from({ length: 1000 }, (_, index) => `copy-${index}`);
    graph.batchUpdate(() => {
      for (const id of ids) {
        const copy = createTestNode('frame', {
          transform: { x: 0, y: 0, width: 120, height: 60, rotation: 0 },
          instance: { componentSetId: 'set', variantId: 'variant' },
        });
        copy.id = id;
        graph.addNode(copy, null);
      }
    });
    const memo = new InstanceTreeMemo();
    const scan = (scanned: readonly string[]) => {
      const pass = memo.pass();
      return scanned.map(
        (instanceId) =>
          resolve(graph, components(graph), undefined, undefined, {
            instanceId,
            memo: pass,
          }).result,
      );
    };
    // Off the front of the page, where a scan would remember them itself.
    const local = ids.slice(-16);
    const remembered = scan(local);
    for (let round = 0; round < 3; round += 1) scan(ids);
    expect(scan(local).map((tree, i) => tree === remembered[i])).toEqual(
      local.map(() => true),
    );
    // What a scan resolves unremembered is still the tree of the moment.
    graph.updateComponent('body', 'transform', { width: 70 });
    for (const result of scan(ids)) expect(layerWidth(result, 'body')).toBe(70);
  });

  it('does not build the body of a text node the walk only read', () => {
    const { graph, components } = fixture();
    const note = createTestNode('text', {});
    note.id = 'note';
    graph.addNode(note, null);
    const memo = new InstanceTreeMemo();
    const build = vi.spyOn(TextBodyStore.prototype, 'fragment');
    const view = { graph, components: components(graph) };
    const recorded = recordInstanceTreeReads(view);
    recorded.input.components.getVariant(NOTE);
    memo.store('kind', 'instance', view, NO_LAYERS, recorded.recording);
    expect(build).not.toHaveBeenCalled();
    build.mockRestore();
  });

  it('replays a re-read text component without building its body', () => {
    const { graph, components } = fixture();
    const note = createTestNode('text', {});
    note.id = 'note';
    graph.addNode(note, null);
    const { yNodes } = graph as unknown as { yNodes: Y.Map<Y.Map<unknown>> };
    // A view decoding the node afresh on every read: a new, unbuilt
    // component over the same body each time.
    const decoded: object[] = [];
    let source = 'note';
    const view = new Proxy(graph, {
      get(target, property) {
        if (property === 'getNode')
          return (id: string) => {
            if (id !== 'note') return target.getNode(id);
            const node = target.getNode(id)!;
            const text = rebuildShadow(yNodes.get(source)!)!.components.text!;
            decoded.push(text);
            return { ...node, components: { ...node.components, text } };
          };
        const value = Reflect.get(target, property, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as SceneGraphLike;
    const memo = new InstanceTreeMemo();
    const input = { graph: view, components: components(view) };
    const recorded = recordInstanceTreeReads(input);
    recorded.input.components.getVariant(NOTE);
    memo.store('kind', 'instance', input, NO_LAYERS, recorded.recording);
    const lookup = () =>
      memo.lookup('kind', 'instance', input, input.components);
    expect(lookup()).toBeDefined();
    expect(decoded).toHaveLength(2);
    for (const text of decoded) expect(builtTextBody(text)).toBeUndefined();
    // Another body is another read.
    const other = createTestNode('text', {});
    other.id = 'other';
    graph.addNode(other, null);
    source = 'other';
    expect(lookup()).toBeUndefined();
  });

  it('walks again when the instance moved: its world placement changed', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo();
    const first = resolve(graph, components(graph), memo).result;
    graph.updateComponent('instance', 'transform', { x: 33 });
    expect(resolve(graph, components(graph), memo).result).not.toBe(first);
  });

  it('charges a shared budget exactly as the walk would', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo();
    resolve(graph, components(graph), memo);
    const fresh = resolve(graph, components(graph), undefined, 1000);
    const shared = resolve(graph, components(graph), memo, 1000);
    expect(shared.remaining).toBe(fresh.remaining);
    expect(fresh.remaining).toBeLessThan(1000);
    // Too small for the walk: the remembered tree is refused the same way.
    const used = 1000 - fresh.remaining!;
    const refusedFresh = resolve(graph, components(graph), undefined, used - 1);
    const refusedShared = resolve(graph, components(graph), memo, used - 1);
    expect(refusedFresh.result.status).toBe('rejected');
    expect(refusedShared.result.status).toBe('rejected');
    expect(refusedShared.remaining).toBe(refusedFresh.remaining);
  });

  it('forgets everything on clear', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo();
    const first = resolve(graph, components(graph), memo).result;
    memo.clear();
    expect(resolve(graph, components(graph), memo).result).not.toBe(first);
    memo.dispose();
    const after = resolve(graph, components(graph), memo).result;
    expect(resolve(graph, components(graph), memo).result).not.toBe(after);
  });
});

/** `count` further copies of the fixture's component, each in its own place. */
function withCopies(count: number) {
  const { graph, components } = fixture();
  const ids = Array.from({ length: count }, (_, index) => `copy-${index}`);
  graph.batchUpdate(() => {
    ids.forEach((id, index) => {
      const copy = createTestNode('frame', {
        transform: {
          x: index * 137.3,
          y: index * -11,
          width: 1,
          height: 1,
          rotation: 0,
        },
        instance: { componentSetId: 'set', variantId: 'variant' },
      });
      copy.id = id;
      graph.addNode(copy, null);
    });
  });
  return { graph, components: components(graph), ids };
}

const treeOf = (result: ResolveInstanceTreeResult) => {
  if (result.status !== 'resolved') throw new Error('unresolved');
  return result.tree;
};

/** What a reader sees of a tree: its boxes and where each stands. */
const picture = (result: ResolveInstanceTreeResult) => {
  const { root, layers } = treeOf(result);
  return [root, ...layers].map(({ target, node, worldAffine }) => ({
    target,
    node,
    worldAffine,
  }));
};

describe('copies of one component', () => {
  it('are laid out once, and each stands in its own place', () => {
    const { graph, components, ids } = withCopies(40);
    const memo = new InstanceTreeMemo();
    const resolveAll = () => {
      const pass = memo.pass();
      return ids.map(
        (instanceId) =>
          resolve(graph, components, undefined, undefined, {
            instanceId,
            memo: pass,
          }).result,
      );
    };
    const alone = (instanceId: string) =>
      picture(
        resolve(graph, components, undefined, undefined, { instanceId }).result,
      );
    expect(resolveAll().map(picture)).toEqual(ids.map(alone));
    expect(memo.misses).toBe(1);
    // An edit of the component costs one more layout, not one per copy.
    graph.updateComponent('body', 'transform', { width: 70 });
    const edited = resolveAll();
    expect(edited.map(picture)).toEqual(ids.map(alone));
    expect(memo.misses).toBe(2);
    const [first, second] = edited.map(treeOf);
    expect(first!.occurrence).toBe(second!.occurrence);
    expect(first!.layers[0]!.worldAffine).not.toEqual(
      second!.layers[0]!.worldAffine,
    );
  });

  it('are compared once in a read during which nothing changes', () => {
    const { graph, components, ids } = withCopies(40);
    const memo = new InstanceTreeMemo();
    const getChildIds = vi.spyOn(graph, 'getChildIds');
    const childReads = (copies: number) => {
      getChildIds.mockClear();
      const pass = memo.pass();
      memo.whileStill(() => {
        for (const instanceId of ids.slice(0, copies))
          resolve(graph, components, undefined, undefined, {
            instanceId,
            memo: pass,
          });
      });
      return getChildIds.mock.calls.length;
    };
    childReads(40);
    expect(childReads(40)).toBe(childReads(1));
    getChildIds.mockRestore();
  });

  it('are compared again once such a read is over', () => {
    const { graph, components, ids } = withCopies(2);
    const memo = new InstanceTreeMemo();
    const widths = () =>
      memo.whileStill(() =>
        ids.map((instanceId) =>
          layerWidth(
            resolve(graph, components, memo, undefined, { instanceId }).result,
            'body',
          ),
        ),
      );
    expect(widths()).toEqual([40, 40]);
    graph.updateComponent('body', 'transform', { width: 70 });
    expect(widths()).toEqual([70, 70]);
  });

  it('are compared again when such a read is told what changed', () => {
    const { graph, components, ids } = withCopies(3);
    const memo = new InstanceTreeMemo();
    const bodyOf = (instanceId: string) =>
      layerWidth(
        resolve(graph, components, memo, undefined, { instanceId }).result,
        'body',
      );
    memo.whileStill(() => {
      expect(bodyOf(ids[0]!)).toBe(40);
      graph.updateComponent('body', 'transform', { width: 70 });
      memo.changed('body');
      expect(bodyOf(ids[1]!)).toBe(70);
      expect(bodyOf(ids[0]!)).toBe(70);
    });
  });

  it('do not share what was found through another view', () => {
    const { graph, components, ids } = withCopies(2);
    const memo = new InstanceTreeMemo();
    const wider = viewWithBodyWidth(graph, 70);
    const wide = {
      ...components,
      resolveComponentSet: (
        reference: Parameters<ComponentIndexReader['resolveComponentSet']>[0],
      ) => {
        const source = components.resolveComponentSet(reference);
        return source && { ...source, scene: wider };
      },
    };
    memo.whileStill(() => {
      for (const instanceId of ids) {
        for (const [view, reader, width] of [
          [graph, components, 40],
          [wider, wide, 70],
        ] as const)
          expect(
            layerWidth(
              resolve(view, reader, memo, undefined, { instanceId }).result,
              'body',
            ),
          ).toBe(width);
      }
    });
  });

  it('tell a projector whose layers a copy was shown with', () => {
    const { graph, components, ids } = withCopies(3);
    const memo = new InstanceTreeMemo();
    const projected = new Set<string>();
    const adopted: [string, string][] = [];
    const projectLayoutNode = Object.assign(
      (node: BaseNode, _key: number, _source: BaseNode, instanceId: string) => {
        projected.add(instanceId);
        return node;
      },
      {
        adopt: (instanceId: string, like: string) => {
          adopted.push([instanceId, like]);
        },
      },
    );
    memo.whileStill(() => {
      for (const instanceId of ids)
        resolve(graph, components, memo, undefined, {
          instanceId,
          projectLayoutNode,
        });
    });
    expect([...projected]).toEqual([ids[0]]);
    expect(adopted).toEqual([
      [ids[1], ids[0]],
      [ids[2], ids[0]],
    ]);
  });

  const ownWidth = (value: number) => ({
    properties: [
      {
        layerPath: [componentLayerId('body')],
        property: {
          kind: 'component-field',
          component: 'transform',
          path: ['width'],
        } as const,
        value: { kind: 'value', value } as const,
      },
    ],
  });
  /** Resolve at each width; how many of them had to be laid out. */
  const layoutsOf = (
    { graph, components }: ReturnType<typeof withCopies>,
    memo: InstanceTreeMemo,
    instanceId: string,
    widths: readonly number[],
  ) => {
    const before = memo.misses;
    for (const width of widths) {
      graph.updateComponent(instanceId, 'instanceOverrides', ownWidth(width));
      const { result } = resolve(graph, components, memo, undefined, {
        instanceId,
      });
      expect(layerWidth(result, 'body')).toBe(width);
    }
    return memo.misses - before;
  };

  it('changed step by step leave no layout of a past step behind', () => {
    const scene = withCopies(1);
    const memo = new InstanceTreeMemo();
    const steps = Array.from({ length: 100 }, (_, index) => 100 + index);
    expect(layoutsOf(scene, memo, scene.ids[0]!, steps)).toBe(steps.length);
    // The last two are kept: a gesture is read beside the document it changes.
    const back = [...steps].reverse();
    expect(layoutsOf(scene, memo, scene.ids[0]!, back)).toBe(steps.length - 2);
  });

  it('keep a layout for as long as one of them shows it', () => {
    const scene = withCopies(2);
    const memo = new InstanceTreeMemo();
    const [moving, standing] = scene.ids as [string, string];
    expect(layoutsOf(scene, memo, standing, [50])).toBe(1);
    expect(layoutsOf(scene, memo, moving, [50, 60, 70, 80])).toBe(3);
    expect(layoutsOf(scene, memo, moving, [50])).toBe(0);
    // Nobody shows it once the last copy has moved on as well.
    expect(layoutsOf(scene, memo, standing, [90, 91])).toBe(2);
    expect(layoutsOf(scene, memo, moving, [92, 93])).toBe(2);
    expect(layoutsOf(scene, memo, moving, [50])).toBe(1);
  });

  it('read a component once to see that it changed, and once to lay it out', () => {
    const { graph, components, ids } = withCopies(1);
    const memo = new InstanceTreeMemo();
    const getNode = vi.spyOn(graph, 'getNode');
    const reads = (used?: InstanceTreeMemo) => {
      getNode.mockClear();
      resolve(graph, components, used, undefined, { instanceId: ids[0]! });
      return getNode.mock.calls.length;
    };
    const walk = reads();
    reads(memo);
    const comparison = reads(memo);
    graph.updateComponent('label', 'transform', { width: 70 });
    expect(reads(memo)).toBeLessThanOrEqual(comparison + walk);
    getNode.mockRestore();
  });

  it('are not compared again for a change outside their component', () => {
    const { graph, components, ids } = withCopies(3);
    const memo = new InstanceTreeMemo();
    memo.whileStill(() => {
      for (const instanceId of ids) {
        resolve(graph, components, memo, undefined, { instanceId });
        graph.updateComponent(instanceId, 'transform', { width: 300 });
        memo.changed(instanceId);
      }
    });
    expect(memo.misses).toBe(1);
    expect(memo.comparisons).toBe(0);
  });

  it('that all differ cost a repeated scan of the page no recording', () => {
    const { graph, components, ids } = withCopies(1000);
    graph.batchUpdate(() => {
      ids.forEach((id, index) =>
        graph.updateComponent(id, 'instanceOverrides', ownWidth(100 + index)),
      );
    });
    const memo = new InstanceTreeMemo();
    const store = vi.spyOn(memo, 'store');
    const recordings = () => {
      store.mockClear();
      const pass = memo.pass();
      for (const instanceId of ids)
        resolve(graph, components, undefined, undefined, {
          instanceId,
          memo: pass,
        });
      return store.mock.calls.length;
    };
    // It may fill its share of the memo first, a part at a time.
    expect(recordings()).toBeLessThanOrEqual(256);
    expect(recordings()).toBeLessThanOrEqual(256);
    expect(recordings()).toBe(0);
    expect(recordings()).toBe(0);
  });

  const ownLabel = (value: string) => ({
    properties: [
      {
        layerPath: [componentLayerId('label')],
        property: { kind: 'text-field', field: 'content' } as const,
        value: { kind: 'value', value } as const,
      },
    ],
  });
  it.each([
    [
      'a text of its own',
      (graph: SceneGraph, id: string) =>
        graph.updateComponent(id, 'instanceOverrides', ownLabel('Mine')),
    ],
    [
      'a hidden root',
      (graph: SceneGraph, id: string) =>
        graph.updateComponent(id, 'appearance', { visible: false }),
    ],
    [
      'a stroke the layout may count',
      (graph: SceneGraph, id: string) =>
        graph.insertCollectionItem(id, 'strokes', {
          ...createDefaultStroke(),
          position: 'inside',
        }),
    ],
    [
      'a turned root',
      (graph: SceneGraph, id: string) =>
        graph.updateComponent(id, 'transform', { rotation: 30 }),
    ],
  ])('with %s are of a kind of their own', (_name, change) => {
    const { graph, components, ids } = withCopies(3);
    change(graph, ids[1]!);
    const memo = new InstanceTreeMemo();
    for (const instanceId of ids)
      expect(
        picture(
          resolve(graph, components, memo, undefined, { instanceId }).result,
        ),
      ).toEqual(
        picture(
          resolve(graph, components, undefined, undefined, { instanceId })
            .result,
        ),
      );
    expect(memo.misses).toBe(2);
  });
});
