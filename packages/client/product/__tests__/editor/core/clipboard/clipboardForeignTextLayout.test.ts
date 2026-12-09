import { afterEach, expect, it, vi } from 'vitest';
import {
  createInstanceNode,
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  readPlainText,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  componentLayerId,
  deepCloneForest,
  resolveInstanceTreeResult,
} from '@repo/engine/scene';
import {
  createInstanceTextLayoutProjection,
  projectInstanceLayoutNode,
  MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  type TextLayoutMetricsProvider,
} from '@repo/renderer/geometry-projection';
import type { RegisteredFont } from '@repo/renderer';
import { WorkspaceDoc } from '@repo/workspace';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { createWorkspaceClipboardTransfer } from '@/features/editor/core/clipboard/createWorkspaceClipboardTransfer';
import {
  freezeClipboardSource,
  frozenClipboardWorkspace,
} from '@/features/editor/core/clipboard/frozenClipboardSource';
import { materializeClipboardComponents } from '@/features/editor/core/clipboard/materializeClipboardComponents';

// One in-memory font registry stands in for the process-wide one; a fake
// render-core measures whatever bytes it currently holds for a family.
const registry = vi.hoisted(() => new Map<string, RegisteredFont>());
vi.mock('@repo/renderer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/renderer')>();
  return {
    ...actual,
    getAllRegistered: () => [...registry.values()],
    registerFont: async (
      family: string,
      buffer: ArrayBuffer,
      options: { weight?: number; italic?: boolean } = {},
    ) => {
      const weight = options.weight ?? 400;
      const italic = options.italic ?? false;
      const hash = Array.from(new Uint8Array(buffer)).join('.');
      registry.set(`${family}|${weight}|${italic}`, {
        family,
        weight,
        italic,
        hash,
        buffer,
      } as unknown as RegisteredFont);
      return hash;
    },
  };
});

const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of documents.splice(0)) await doc.destroy();
  registry.clear();
});

async function documentState(workspaceId: string) {
  const doc = await WorkspaceDoc.createEphemeral({ workspaceId });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const state = createStateProvider({
    document: doc,
    state: mainCanvasViewState,
    signal: new AbortController().signal,
    isCurrent: () => true,
    getPage: () => page,
    getGraph: () => page.sceneGraph,
  });
  return { doc, page, state };
}
type DocumentState = Awaited<ReturnType<typeof documentState>>;

/** Width follows the text's encoded size, height the wrap width and the face. */
function contentMetrics(
  face: () => number = () => 1,
): TextLayoutMetricsProvider & {
  measureText: ReturnType<typeof vi.fn>;
} {
  return {
    internFont: () => 1,
    measureText: vi.fn(({ revision, document, boxWidth }) => ({
      revision,
      logicalSize: {
        width: document.byteLength * 0.75 * face(),
        height:
          Math.ceil(
            (document.byteLength * face()) / Math.max(1, boxWidth / 4),
          ) * 11.5,
      },
      firstLine: { blockSize: 11.5, baselineFromTop: 9 },
    })),
  };
}

function copyRoots(
  source: DocumentState,
  ids: readonly string[],
  metrics: TextLayoutMetricsProvider | null = null,
) {
  const graph = source.page.sceneGraph;
  const originals = new Map<string, string>();
  const items = deepCloneForest(graph, [...ids], 'independent').map(
    (nodes, index) => {
      const original = [
        graph.getNode(ids[index]!)!,
        ...graph.getDescendants(ids[index]!),
      ];
      nodes.forEach((node, at) => originals.set(node.id, original[at]!.id));
      return {
        kind: 'subtree' as const,
        rootId: nodes[0]!.id,
        nodes,
        destinationParentId: null,
      };
    },
  );
  return {
    items,
    originals,
    snapshot: createWorkspaceClipboardTransfer(
      () => source.doc,
      () => metrics,
    ).capture(source.state, items, originals),
  };
}

async function paste(
  target: DocumentState,
  snapshot: unknown,
  metrics: TextLayoutMetricsProvider | null,
) {
  const result = await createWorkspaceClipboardTransfer(
    () => target.doc,
    () => metrics,
  ).preparePaste(target.state, snapshot);
  return result.items.flatMap((item) =>
    item.kind === 'subtree' ? item.nodes : [],
  );
}

/** A set whose auto-sized label sits in a Flex column, plus `count` placements. */
async function labelledSet(
  source: DocumentState,
  options: {
    count?: number;
    family?: string;
    prepare?: (
      instances: BaseNode[],
      path: ReturnType<typeof componentLayerId>,
    ) => void;
  } = {},
) {
  const variant = createNode('frame', {
    transform: { width: 120.5, height: 80.25 },
    children: {
      clipContent: false,
      flexLayout: {
        ...(await import('@repo/engine/layout')).DEFAULT_FLEX_LAYOUT,
        direction: 'vertical',
        sizing: { horizontal: 'fixed', vertical: 'hug' },
        padding: { top: 3.5, bottom: 3.5, left: 0, right: 0 },
        distribution: { mode: 'packed', gap: 4.25 },
      },
    },
  });
  const set = wrapVariantInComponentSet(variant);
  const path = componentLayerId('label');
  const label = createNode(
    'text',
    { transform: { width: 100, height: 10 }, componentLayer: { id: path } },
    {
      content: { textContent: 'A label that wraps on the canvas.' },
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        ...(options.family ? { fontFamily: options.family } : {}),
      },
    },
  );
  label.components.text!.autoResize = 'auto-height';
  const sibling = createNode('rect', {
    transform: { width: 20, height: 10 },
    componentLayer: { id: componentLayerId('sibling') },
  });
  const instances = Array.from({ length: options.count ?? 1 }, (_, index) => {
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: { ...variant.components.transform, x: index * 200 + 0.375 },
    });
    return instance;
  });
  options.prepare?.(instances, path);
  await source.doc.atomic('Fixture', () => {
    const graph = source.page.sceneGraph;
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(label, variant.id);
    graph.addNode(sibling, variant.id);
    for (const instance of instances) graph.addNode(instance);
  });
  return { set, variant, label, path, instances };
}

function geometry(nodes: readonly BaseNode[]) {
  return nodes.map(({ type, components }) => ({
    type,
    transform: components.transform,
    text: components.text ? readPlainText(components.text.doc) : undefined,
  }));
}

it('pastes the same occurrence geometry the copy-time measurement produced', async () => {
  const source = await documentState('layout-equality-source');
  const target = await documentState('layout-equality-target');
  // The second placement overrides its label, so it is measured on its own.
  const { instances } = await labelledSet(source, {
    count: 2,
    prepare: (instances, path) => {
      instances[1]!.components.instanceOverrides = {
        properties: [
          {
            layerPath: [path],
            property: { kind: 'text-field', field: 'content' },
            value: {
              kind: 'value',
              value:
                'A much longer label that wraps across several more lines here.',
            },
          },
        ],
      };
    },
  });
  const metrics = contentMetrics();
  const ids = instances.map(({ id }) => id);
  const { items, originals, snapshot } = copyRoots(source, ids);
  // The reference is the former copy-time path: resolve each copied
  // occurrence on the live source and measure it there, then materialize the
  // foreign form with exactly those sizes.
  const graph = source.page.sceneGraph;
  const projection = createInstanceTextLayoutProjection(
    metrics,
    MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  );
  const sizes = new Map<
    string,
    Map<number, { width: number; height: number }>
  >();
  for (const item of items) {
    const sourceId = originals.get(item.rootId)!;
    const occurrence = new Map<number, { width: number; height: number }>();
    resolveInstanceTreeResult({
      pageId: source.page.id,
      graph,
      components: source.doc.componentIndex,
      instanceId: sourceId,
      projectLayoutNode: (node, key, from) => {
        const projected = projectInstanceLayoutNode(
          projection,
          sourceId,
          node,
          key,
          from,
        );
        if (projected !== node) {
          const { width, height } = projected.components.transform;
          occurrence.set(key, { width, height });
        }
        return projected;
      },
    });
    sizes.set(item.rootId, occurrence);
  }
  const frozen = freezeClipboardSource(
    source.doc,
    source.page.id,
    graph,
    items,
    originals,
  );
  const reference = await frozenClipboardWorkspace(frozen);
  const expected = materializeClipboardComponents(
    reference.doc,
    reference.pageId,
    reference.graph,
    frozen.items,
    new Map(
      items.flatMap((item) => item.nodes.map((node) => [node.id, node.id])),
    ),
    (node, key, _source, instanceId) => {
      const size = sizes.get(instanceId)?.get(key);
      return size
        ? {
            ...node,
            components: {
              ...node.components,
              transform: { ...node.components.transform, ...size },
            },
          }
        : node;
    },
  ).flatMap((item) => (item.kind === 'subtree' ? item.nodes : []));
  await reference.doc.destroy();
  await source.doc.destroy();
  const pasted = await paste(target, snapshot, metrics);
  expect(geometry(pasted)).toEqual(geometry(expected));
  const labels = pasted.filter(({ type }) => type === 'text');
  expect(labels).toHaveLength(2);
  expect(labels[0]!.components.transform.height).not.toBe(
    labels[1]!.components.transform.height,
  );
});

it('measures each unique occurrence once on the pasting canvas', async () => {
  const counts: number[] = [];
  for (const count of [4, 64]) {
    const source = await documentState(`layout-unique-source-${count}`);
    const target = await documentState(`layout-unique-target-${count}`);
    const { instances } = await labelledSet(source, { count });
    const { snapshot } = copyRoots(
      source,
      instances.map(({ id }) => id),
    );
    const metrics = contentMetrics();
    const pasted = await paste(target, snapshot, metrics);
    expect(pasted.filter(({ type }) => type === 'text')).toHaveLength(count);
    counts.push(metrics.measureText.mock.calls.length);
  }
  expect(counts[0]).toBeGreaterThan(0);
  expect(counts[1]).toBe(counts[0]);
});

it('measures a nested overridden label once for placements that share their inputs', async () => {
  const counts: number[] = [];
  for (const count of [4, 64]) {
    const source = await documentState(`layout-nested-source-${count}`);
    const target = await documentState(`layout-nested-target-${count}`);
    const inner = await labelledSet(source);
    const outerVariant = createNode('frame');
    const outerSet = wrapVariantInComponentSet(outerVariant);
    // The override makes the nested label an occurrence of its own; outer
    // placements without inputs of their own still share its one measurement.
    const nested = createInstanceNode({
      componentSetId: inner.set.id,
      variantId: inner.variant.id,
      transform: inner.variant.components.transform,
    });
    nested.components.componentLayer = { id: componentLayerId('nested') };
    nested.components.instanceOverrides = {
      properties: [
        {
          layerPath: [inner.path],
          property: { kind: 'text-field', field: 'content' },
          value: { kind: 'value', value: 'Overridden inside the definition.' },
        },
      ],
    };
    const outers = Array.from({ length: count }, (_, index) =>
      createInstanceNode({
        componentSetId: outerSet.id,
        variantId: outerVariant.id,
        transform: { ...outerVariant.components.transform, x: index * 300 },
      }),
    );
    await source.doc.atomic('Nested fixture', () => {
      const graph = source.page.sceneGraph;
      graph.addNode(outerSet);
      graph.addNode(outerVariant, outerSet.id);
      graph.addNode(nested, outerVariant.id);
      for (const outer of outers) graph.addNode(outer);
    });
    const { snapshot } = copyRoots(
      source,
      outers.map(({ id }) => id),
    );
    const metrics = contentMetrics();
    const pasted = await paste(target, snapshot, metrics);
    const labels = pasted.filter(({ type }) => type === 'text');
    expect(labels).toHaveLength(count);
    expect(
      new Set(labels.map((label) => label.components.transform.height)).size,
    ).toBe(1);
    counts.push(metrics.measureText.mock.calls.length);
  }
  expect(counts).toEqual([1, 1]);
});

it('keeps the text and size of copy time when the source is edited after the copy', async () => {
  const source = await documentState('layout-snapshot-source');
  const target = await documentState('layout-snapshot-target');
  const { instances, label } = await labelledSet(source);
  const before = await (async () => {
    const other = await documentState('layout-snapshot-reference');
    const { snapshot } = copyRoots(source, [instances[0]!.id]);
    return geometry(await paste(other, snapshot, contentMetrics()));
  })();
  const { snapshot } = copyRoots(source, [instances[0]!.id]);
  await source.doc.atomic('Edit after copy', () =>
    source.page.sceneGraph.editTextBody(label.id, (body) =>
      body.setPlainText(
        'An edit made after the copy, long enough to wrap again and again.',
      ),
    ),
  );
  const pasted = geometry(await paste(target, snapshot, contentMetrics()));
  expect(pasted).toEqual(before);
  expect(pasted.find(({ type }) => type === 'text')?.text).toBe(
    'A label that wraps on the canvas.',
  );
});

it('measures with the faces of copy time when a slot is replaced after the copy', async () => {
  const { registerFont } = await import('@repo/renderer');
  const copied = new Uint8Array([1, 7, 7]);
  await registerFont('Swap', copied.slice().buffer, { weight: 400 });
  const face = () => new Uint8Array(registry.get('Swap|400|false')!.buffer)[0]!;
  const source = await documentState('layout-swap-source');
  const target = await documentState('layout-swap-target');
  const { instances } = await labelledSet(source, { family: 'Swap' });
  const reference = geometry(
    await paste(
      await documentState('layout-swap-reference'),
      copyRoots(source, [instances[0]!.id]).snapshot,
      contentMetrics(face),
    ),
  );
  const { snapshot } = copyRoots(source, [instances[0]!.id]);
  await source.doc.destroy();
  await registerFont('Swap', new Uint8Array([3, 7, 7]).buffer, { weight: 400 });
  const pasted = geometry(await paste(target, snapshot, contentMetrics(face)));
  expect(pasted).toEqual(reference);
  expect(face()).toBe(1);
});

it.each(['same file', 'different file'] as const)(
  'measures overlapping pastes with each canvas in the %s and reuses its result',
  async (scenario) => {
    const source = await documentState('overlap-source');
    const first = await documentState('overlap-first');
    const second =
      scenario === 'same file' ? first : await documentState('overlap-second');
    const { instances } = await labelledSet(source);
    const { snapshot } = copyRoots(source, [instances[0]!.id]);
    const small = contentMetrics(() => 1);
    const large = contentMetrics(() => 2);
    const [a, b] = await Promise.all([
      paste(first, snapshot, small),
      paste(second, snapshot, large),
    ]);
    const height = (nodes: readonly BaseNode[]) =>
      nodes.find((node) => node.type === 'text')!.components.transform.height;
    expect(height(b)).toBeGreaterThan(height(a));
    await paste(first, snapshot, small);
    expect(small.measureText).toHaveBeenCalledTimes(1);
    expect(large.measureText).toHaveBeenCalledTimes(1);
  },
);

it('resolves the copied occurrences for their exact resources past the superset budget', async () => {
  const source = await documentState('superset-budget-source');
  const variant = createNode('frame');
  const set = wrapVariantInComponentSet(variant);
  const unused = createNode('frame', {
    componentVariant: variant.components.componentVariant,
    fills: {
      fills: [
        {
          paint: { type: 'image', imageHash: 'huge-unused', scaleMode: 'fill' },
          opacity: 1,
          visible: true,
        },
      ],
    },
  });
  const used = createNode('image', {
    componentLayer: { id: componentLayerId('photo') },
    image: { src: 'small-used', fit: 'cover' },
  });
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: variant.components.transform,
  });
  await source.doc.atomic('Fixture', () => {
    const graph = source.page.sceneGraph;
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(unused, set.id);
    graph.addNode(used, variant.id);
    graph.addNode(instance);
    source.doc.addImage('huge-unused', new Uint8Array(33 * 1024 * 1024));
    source.doc.addImage('small-used', new Uint8Array([1]));
  });
  const images = vi.spyOn(source.doc, 'getImage');
  const { snapshot } = copyRoots(source, [instance.id]);
  // The superset read is discarded for the precise one; only that is retained.
  expect(images.mock.calls.at(-1)).toEqual(['small-used']);
  const target = await documentState('superset-budget-target');
  await source.doc.destroy();
  const result = await createWorkspaceClipboardTransfer(
    () => target.doc,
  ).preparePaste(target.state, snapshot);
  await target.state.commit('Paste', () => result.stageResources());
  expect(target.doc.hasImage('small-used')).toBe(true);
  expect(target.doc.hasImage('huge-unused')).toBe(false);
});
