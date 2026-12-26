import { describe, expect, it, vi } from 'vitest';
import type * as Y from 'yjs';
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
  memo?: InstanceTreeMemo<ResolveInstanceTreeResult>,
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

describe('InstanceTreeMemo', () => {
  it('answers a repeated read with the remembered tree', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo<ResolveInstanceTreeResult>();
    const first = resolve(graph, components(graph), memo).result;
    expect(first.status).toBe('resolved');
    expect(resolve(graph, components(graph), memo).result).toBe(first);
  });

  it('counts the reads no remembered tree answered', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo<ResolveInstanceTreeResult>();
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
    const memo = new InstanceTreeMemo<ResolveInstanceTreeResult>();
    const first = resolve(graph, components(graph), memo).result;
    const view = copyingView(graph);
    expect(resolve(view, components(view), memo).result).toBe(first);
  });

  it('keeps the tree when only the set moved on the canvas', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo<ResolveInstanceTreeResult>();
    const first = resolve(graph, components(graph), memo).result;
    graph.updateComponent('set', 'transform', { x: 900 });
    expect(resolve(graph, components(graph), memo).result).toBe(first);
  });

  it('walks again when a source layer changed, and matches a fresh walk', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo<ResolveInstanceTreeResult>();
    const first = resolve(graph, components(graph), memo).result;
    graph.updateComponent('body', 'transform', { width: 70 });
    const next = resolve(graph, components(graph), memo).result;
    expect(next).not.toBe(first);
    expect(next).toEqual(resolve(graph, components(graph)).result);
  });

  it('walks again when a source text body was edited in place', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo<ResolveInstanceTreeResult>();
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
    const memo = new InstanceTreeMemo<ResolveInstanceTreeResult>();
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
    const memo = new InstanceTreeMemo<ResolveInstanceTreeResult>();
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
    const memo = new InstanceTreeMemo<ResolveInstanceTreeResult>();
    const build = vi.spyOn(TextBodyStore.prototype, 'fragment');
    const recorded = recordInstanceTreeReads({
      graph,
      components: components(graph),
    });
    recorded.input.graph.getNode('note');
    memo.store(
      'instance',
      { pageId: PAGE, result: { status: 'unavailable' }, charged: 0, peak: 0 },
      recorded.recording,
    );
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
    const memo = new InstanceTreeMemo<ResolveInstanceTreeResult>();
    const recorded = recordInstanceTreeReads({
      graph: view,
      components: components(view),
    });
    recorded.input.graph.getNode('note');
    memo.store(
      'instance',
      { pageId: PAGE, result: { status: 'unavailable' }, charged: 0, peak: 0 },
      recorded.recording,
    );
    const input = { pageId: PAGE, graph: view, components: components(view) };
    expect(memo.lookup('instance', input)).toBeDefined();
    expect(decoded).toHaveLength(2);
    for (const text of decoded) expect(builtTextBody(text)).toBeUndefined();
    // Another body is another read.
    const other = createTestNode('text', {});
    other.id = 'other';
    graph.addNode(other, null);
    source = 'other';
    expect(memo.lookup('instance', input)).toBeUndefined();
  });

  it('walks again when the instance moved: its world placement changed', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo<ResolveInstanceTreeResult>();
    const first = resolve(graph, components(graph), memo).result;
    graph.updateComponent('instance', 'transform', { x: 33 });
    expect(resolve(graph, components(graph), memo).result).not.toBe(first);
  });

  it('charges a shared budget exactly as the walk would', () => {
    const { graph, components } = fixture();
    const memo = new InstanceTreeMemo<ResolveInstanceTreeResult>();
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
    const memo = new InstanceTreeMemo<ResolveInstanceTreeResult>();
    const first = resolve(graph, components(graph), memo).result;
    memo.clear();
    expect(resolve(graph, components(graph), memo).result).not.toBe(first);
    memo.dispose();
    const after = resolve(graph, components(graph), memo).result;
    expect(resolve(graph, components(graph), memo).result).not.toBe(after);
  });
});
