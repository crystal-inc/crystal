import { afterEach, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { solidFill } from '@repo/paint';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import {
  createNode,
  createInstanceNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  captureTextRange,
  textFragmentToPmJson,
} from '@repo/engine/nodes';
import {
  deepCloneSubtree,
  deepCloneForest,
  componentLayerId,
} from '@repo/engine/scene';
import { parseTokenId, TokenThemeStore } from '@repo/engine/tokens';
import {
  configureWorkspaceBackend,
  defaultWorkspaceBackend,
  WorkspaceDoc,
  type WorkspaceBackend,
  type WorkspacePage,
} from '@repo/workspace';
import type { TextLayoutMetricsProvider } from '@repo/renderer/geometry-projection';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { createWorkspaceClipboardTransfer } from '@/features/editor/core/clipboard/createWorkspaceClipboardTransfer';
import {
  freezeClipboardSource,
  frozenClipboardWorkspace,
} from '@/features/editor/core/clipboard/frozenClipboardSource';

const materialized = vi.hoisted(() => ({ calls: 0 }));
vi.mock(
  '@/features/editor/core/clipboard/materializeClipboardComponents',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('@/features/editor/core/clipboard/materializeClipboardComponents')
      >();
    return {
      materializeClipboardComponents: (
        ...args: Parameters<typeof original.materializeClipboardComponents>
      ) => {
        materialized.calls += 1;
        return original.materializeClipboardComponents(...args);
      },
    };
  },
);

const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of documents.splice(0)) await doc.destroy();
  materialized.calls = 0;
});

async function documentState(workspaceId: string, backend?: WorkspaceBackend) {
  const doc = await WorkspaceDoc.createEphemeral({ workspaceId, backend });
  return bindDocument(doc, doc.getPages()[0]!);
}

function bindDocument(doc: WorkspaceDoc, page: WorkspacePage) {
  documents.push(doc);
  const state = createStateProvider({
    document: doc,
    state: mainCanvasViewState,
    signal: new AbortController().signal,
    isCurrent: () => true,
    getPage: () => page,
    getGraph: () => page.sceneGraph,
  });
  return {
    doc,
    page,
    state,
    clipboard: createWorkspaceClipboardTransfer(() => doc),
  };
}

it('skips the token library for unbound copies and freezes visible bindings at copy time', async () => {
  const source = await documentState('token-copy-source');
  const target = await documentState('token-copy-target');
  const { tokenStore } = source.doc;
  const id = parseTokenId('size');
  const plain = createNode('rect');
  const bound = createNode('rect', {
    valueSources: { sources: { 'transform:width': { source: '{size}' } } },
  });
  const graph = source.page.sceneGraph;
  await source.doc.atomic('Fixture', () => {
    tokenStore.addSet(
      {
        id: 's',
        name: 'Sizes',
        tokens: {
          [id]: {
            id,
            name: 'Size',
            path: 'size',
            type: 'sizing',
            value: { type: 'sizing', source: '20px' },
          },
        },
      },
      { status: 'enabled' },
    );
    graph.addNode(plain);
    graph.addNode(bound);
  });
  const copy = (sourceId: string) => {
    const nodes = deepCloneSubtree(graph, sourceId, 'independent');
    const rootId = nodes[0]!.id;
    return source.clipboard.capture(
      source.state,
      [{ kind: 'subtree', rootId, nodes, destinationParentId: null }],
      new Map([[rootId, sourceId]]),
    );
  };
  const library = vi.spyOn(tokenStore, 'getSetOrder');
  copy(plain.id);
  expect(library).not.toHaveBeenCalled();
  library.mockRestore();
  const preview = tokenStore.getPreviewStore().forOwner(Symbol('color-panel'));
  const token = tokenStore.getSet('s')!.tokens.get(id)!;
  preview.set({ ...token, value: { type: 'sizing', source: '71px' } });
  const snapshot = copy(bound.id);
  preview.clear();
  await source.doc.destroy();
  const result = await target.clipboard.preparePaste(target.state, snapshot);
  const item = result.items[0];
  expect(
    item?.kind === 'subtree' && item.nodes[0]?.components.transform.width,
  ).toBe(71);
});

it('pastes into another file past unrelated Tokens an import would refuse', async () => {
  const source = await documentState('token-damage-source');
  const target = await documentState('token-damage-target');
  const { tokenStore } = source.doc;
  const size = parseTokenId('size');
  const first = parseTokenId('unrelated-a');
  const second = parseTokenId('unrelated-b');
  const bound = createNode('rect', {
    valueSources: { sources: { 'transform:width': { source: '{size}' } } },
  });
  const graph = source.page.sceneGraph;
  await source.doc.atomic('Fixture', () => {
    tokenStore.addSet(
      {
        id: 's',
        name: 'Sizes',
        tokens: {
          [size]: {
            id: size,
            name: 'Size',
            path: 'size',
            type: 'sizing',
            value: { type: 'sizing', source: '20px' },
          },
        },
      },
      { status: 'enabled' },
    );
    graph.addNode(bound);
  });
  // Two peers naming one path at once: the engine keeps both.
  const peer = await WorkspaceDoc.createEphemeralFromSnapshot(
    source.doc.captureSnapshot(),
  );
  documents.push(peer);
  const record = {
    setId: 's',
    path: 'unrelated',
    type: 'sizing',
    value: { type: 'sizing', source: '1px' },
  };
  tokenStore.setToken('s', first, record as never);
  peer.tokenStore.setToken('s', second, record as never);
  Y.applyUpdate(
    source.doc.ydoc,
    Y.encodeStateAsUpdate(peer.ydoc, Y.encodeStateVector(source.doc.ydoc)),
  );
  expect(
    [...tokenStore.getSet('s')!.tokens.values()].filter(
      (t) => t.path === 'unrelated',
    ),
  ).toHaveLength(2);
  const nodes = deepCloneSubtree(graph, bound.id, 'independent');
  const rootId = nodes[0]!.id;
  const snapshot = source.clipboard.capture(
    source.state,
    [{ kind: 'subtree', rootId, nodes, destinationParentId: null }],
    new Map([[rootId, bound.id]]),
  );
  const result = await target.clipboard.preparePaste(target.state, snapshot);
  const item = result.items[0];
  expect(
    item?.kind === 'subtree' && item.nodes[0]?.components.transform.width,
  ).toBe(20);
});

it('pastes into another file past a Token Theme naming a Set a peer removed', async () => {
  const source = await documentState('theme-damage-source');
  const target = await documentState('theme-damage-target');
  const { tokenStore } = source.doc;
  const size = parseTokenId('size');
  const bound = createNode('rect', {
    valueSources: { sources: { 'transform:width': { source: '{size}' } } },
  });
  const themes = new TokenThemeStore(tokenStore);
  await source.doc.atomic('Fixture', () => {
    tokenStore.addSet(
      {
        id: 's',
        name: 'Sizes',
        tokens: {
          [size]: {
            id: size,
            name: 'Size',
            path: 'size',
            type: 'sizing',
            value: { type: 'sizing', source: '20px' },
          },
        },
      },
      { status: 'enabled' },
    );
    tokenStore.addSet(
      { id: 's2', name: 'Other', tokens: {} },
      { status: 'enabled' },
    );
    expect(themes.createGroup({ id: 'g', name: 'Mode' }).ok).toBe(true);
    expect(
      themes.createTokenTheme({
        id: 't1',
        name: 'Light',
        groupId: 'g',
        sets: [{ setId: 's', status: 'enabled' }],
      }).ok,
    ).toBe(true);
    source.page.sceneGraph.addNode(bound);
  });
  // One peer adds a Set to the Theme while another removes that Set.
  const peer = await WorkspaceDoc.createEphemeralFromSnapshot(
    source.doc.captureSnapshot(),
  );
  documents.push(peer);
  expect(
    themes.editTokenTheme('t1', {
      sets: [
        { setId: 's', status: 'enabled' },
        { setId: 's2', status: 'enabled' },
      ],
    }).ok,
  ).toBe(true);
  peer.tokenStore.removeSet('s2');
  Y.applyUpdate(
    source.doc.ydoc,
    Y.encodeStateAsUpdate(peer.ydoc, Y.encodeStateVector(source.doc.ydoc)),
  );
  const nodes = deepCloneSubtree(
    source.page.sceneGraph,
    bound.id,
    'independent',
  );
  const rootId = nodes[0]!.id;
  const snapshot = source.clipboard.capture(
    source.state,
    [{ kind: 'subtree', rootId, nodes, destinationParentId: null }],
    new Map([[rootId, bound.id]]),
  );
  const result = await target.clipboard.preparePaste(target.state, snapshot);
  const item = result.items[0];
  expect(
    item?.kind === 'subtree' && item.nodes[0]?.components.transform.width,
  ).toBe(20);
});

it('derives the form another file receives only when another file pastes it', async () => {
  const source = await documentState('lazy-foreign-source');
  const variant = createNode('frame', {
    transform: { x: 0, y: 0, width: 40, height: 30, rotation: 0 },
  });
  const set = wrapVariantInComponentSet(variant);
  const instances = Array.from({ length: 20 }, (_, index) =>
    createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: { x: index * 50, y: 100, width: 40, height: 30, rotation: 0 },
    }),
  );
  await source.doc.atomic('Fixture', () => {
    source.page.sceneGraph.addNode(set);
    source.page.sceneGraph.addNode(variant, set.id);
    for (const instance of instances) source.page.sceneGraph.addNode(instance);
  });
  const sourceNodeIds = new Map<string, string>();
  const items = instances.map((instance) => {
    const nodes = deepCloneSubtree(
      source.page.sceneGraph,
      instance.id,
      'independent',
    );
    sourceNodeIds.set(nodes[0]!.id, instance.id);
    return {
      kind: 'subtree' as const,
      destinationParentId: null,
      rootId: nodes[0]!.id,
      nodes,
    };
  });

  const variantReads = vi.spyOn(source.doc.componentIndex, 'getVariant');
  const snapshot = source.clipboard.capture(source.state, items, sourceNodeIds);
  expect(variantReads).not.toHaveBeenCalled();
  // A copy pays for none of it, however many instances it holds.
  expect(materialized.calls).toBe(0);
  // A paste into its own file uses the copy as it is.
  const own = await source.clipboard.preparePaste(source.state, snapshot);
  expect(own.items).toBe(items);
  expect(materialized.calls).toBe(0);

  // The source changes and closes; another file still receives the copy as it
  // was, its instances frozen into local components.
  await source.doc.atomic('Edit after copy', () =>
    source.page.sceneGraph.updateComponent(variant.id, 'transform', {
      width: 90,
    }),
  );
  await source.doc.destroy();
  const target = await documentState('lazy-foreign-target');
  const [foreign, concurrent] = await Promise.all([
    target.clipboard.preparePaste(target.state, snapshot),
    target.clipboard.preparePaste(target.state, snapshot),
  ]);
  expect(concurrent.items).toEqual(foreign.items);
  expect(materialized.calls).toBe(1);
  const roots = foreign.items.flatMap((item) =>
    item.kind === 'subtree' ? [item.nodes[0]!] : [],
  );
  expect(roots).toHaveLength(20);
  for (const root of roots) {
    expect(root.components.componentSet).toBeDefined();
    expect(root.components.instance).toBeUndefined();
  }
  const variants = foreign.items.flatMap((item) =>
    item.kind === 'subtree' ? item.nodes.slice(1, 2) : [],
  );
  for (const local of variants)
    expect(local.components.transform.width).toBe(40);
  // Derived once, then reused.
  await target.clipboard.preparePaste(target.state, snapshot);
  expect(materialized.calls).toBe(1);
});

it('pastes a component occurrence after source close without importing assets of an unused variant', async () => {
  const source = await documentState('component-assets-source');
  const target = await documentState('component-assets-target');
  const variant = createNode('frame');
  const set = wrapVariantInComponentSet(variant);
  const otherVariant = createNode('frame', {
    componentVariant: variant.components.componentVariant,
    fills: {
      fills: [
        {
          paint: {
            type: 'image',
            imageHash: 'other-variant-image',
            scaleMode: 'fill',
          },
          opacity: 1,
          visible: true,
        },
      ],
    },
  });
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: variant.components.transform,
  });
  const second = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: variant.components.transform,
  });
  second.components.instanceOverrides = {
    properties: [
      {
        layerPath: [],
        property: { kind: 'node-field', field: 'name' },
        value: { kind: 'value', value: 'Second occurrence' },
      },
    ],
  };
  const unusedFont = 'Unused variant face';
  const unusedText = createNode(
    'text',
    { componentLayer: { id: componentLayerId('label') } },
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: unusedFont,
      },
      content: { textContent: 'Unused label' },
    },
  );
  const activeImage = createNode('image', {
    componentLayer: { id: componentLayerId('active-photo') },
    image: { src: 'active-photo', fit: 'cover' },
  });
  const bytes = new Uint8Array([2, 4, 6]);
  await source.doc.atomic('Fixture', () => {
    const graph = source.page.sceneGraph;
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(otherVariant, set.id);
    graph.addNode(unusedText, otherVariant.id);
    graph.addNode(activeImage, variant.id);
    graph.addNode(instance);
    graph.addNode(second);
    source.doc.addFont({
      id: 'unused-face',
      family: unusedFont,
      weight: 400,
      italic: false,
      bytes,
    });
    source.doc.addImage('other-variant-image', bytes);
    source.doc.addImage('active-photo', bytes);
  });
  const images = vi.spyOn(source.doc, 'getImage');
  const fonts = vi.spyOn(source.doc, 'getFont');
  const variants = vi.spyOn(source.doc.componentIndex, 'getVariant');
  copyRoots(source, [instance.id]);
  const readsForOneInstance = variants.mock.calls.length;
  variants.mockClear();
  images.mockClear();
  fonts.mockClear();
  const snapshot = copyRoots(source, [instance.id, second.id]);
  expect(variants).toHaveBeenCalledTimes(readsForOneInstance);
  // The copy resolves no occurrence: it keeps every frozen variant's bodies
  // (bounded by the superset budget), and the foreign paste takes only those
  // its occurrence draws.
  expect(images.mock.calls.flat().sort()).toEqual([
    'active-photo',
    'other-variant-image',
  ]);
  expect(fonts.mock.calls).toEqual([['unused-face']]);
  await source.doc.destroy();
  const result = await target.clipboard.preparePaste(target.state, snapshot);
  expect(result.items).toHaveLength(2);
  await target.state.commit('Paste component', () => result.stageResources());
  expect(target.doc.getImage('active-photo')).toEqual(bytes);
  expect(target.doc.hasImage('other-variant-image')).toBe(false);
  expect(target.doc.hasFontResource('unused-face')).toBe(false);
});

it('transfers an image overriding an empty placeholder and skips an override for a deleted layer', async () => {
  const source = await documentState('override-image-source');
  const target = await documentState('override-image-target');
  const variant = createNode('frame');
  const set = wrapVariantInComponentSet(variant);
  const layer = componentLayerId('photo');
  const image = createNode('image', {
    componentLayer: { id: layer },
    image: { src: '', fit: 'cover' },
  });
  const oldLayer = componentLayerId('old-photo');
  const removed = createNode('image', { componentLayer: { id: oldLayer } });
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: variant.components.transform,
  });
  instance.components.instanceOverrides = {
    properties: [
      {
        layerPath: [layer],
        property: {
          kind: 'component-field',
          component: 'image',
          path: ['src'],
        },
        value: { kind: 'value', value: 'alternate-photo' },
      },
      {
        layerPath: [oldLayer],
        property: {
          kind: 'component-field',
          component: 'image',
          path: ['src'],
        },
        value: { kind: 'value', value: 'unused-photo' },
      },
    ],
  };
  const bytes = new Uint8Array([1, 2, 3]);
  await source.doc.atomic('Fixture', () => {
    const graph = source.page.sceneGraph;
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(image, variant.id);
    graph.addNode(removed, variant.id);
    graph.addNode(instance);
    source.doc.addImage('alternate-photo', bytes);
    source.doc.addImage('unused-photo', bytes);
  });
  await source.doc.atomic('Delete image layer', () =>
    source.page.sceneGraph.removeNode(removed.id),
  );
  const images = vi.spyOn(source.doc, 'getImage');
  const snapshot = copyRoots(source, [instance.id]);
  // The copy keeps every overridden source; the paste transfers the drawn one.
  expect(images.mock.calls.flat().sort()).toEqual([
    'alternate-photo',
    'unused-photo',
  ]);
  await source.doc.destroy();
  const result = await target.clipboard.preparePaste(target.state, snapshot);
  await target.state.commit('Paste image', () => result.stageResources());
  expect(target.doc.getImage('alternate-photo')).toEqual(bytes);
  expect(target.doc.hasImage('unused-photo')).toBe(false);
});

it('measures auto-sized occurrence text with the pasting canvas, not at copy time', async () => {
  const source = await documentState('instance-text-source');
  const target = await documentState('instance-text-target');
  const variant = createNode('frame');
  const set = wrapVariantInComponentSet(variant);
  const label = createNode(
    'text',
    { componentLayer: { id: componentLayerId('label') } },
    {
      content: { textContent: 'Source text' },
      creationProperties: DEFAULT_TEXT_CREATION_PROPERTIES,
    },
  );
  label.components.text!.autoResize = 'auto-both';
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: variant.components.transform,
  });
  const graph = source.page.sceneGraph;
  await source.doc.atomic('Fixture', () => {
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(label, variant.id);
    graph.addNode(instance);
  });
  const sourceMeasure = vi.fn(() => {
    throw Error('Copy must not measure');
  });
  const transfer = createWorkspaceClipboardTransfer(
    () => source.doc,
    () => ({ internFont: () => 1, measureText: sourceMeasure }),
  );
  const nodes = deepCloneSubtree(graph, instance.id, 'independent');
  const rootId = nodes[0]!.id;
  const snapshot = transfer.capture(
    source.state,
    [{ kind: 'subtree', destinationParentId: null, rootId, nodes }],
    new Map([[rootId, instance.id]]),
  );
  // Faces are process-wide and pushed into every render-core, so the pasting
  // canvas measures the copy as its source would have; the copy keeps none.
  expect(sourceMeasure).not.toHaveBeenCalled();
  expect(materialized.calls).toBe(0);
  const sourceText = graph.getNode(label.id)!.components.text!;
  const readSourceText = vi.spyOn(sourceText, 'doc', 'get');
  await source.doc.destroy();
  const measure = vi.fn(({ revision }: { revision: number }) => ({
    revision,
    logicalSize: { width: 213, height: 31 },
    firstLine: { blockSize: 31, baselineFromTop: 20 },
  }));
  const pasting = createWorkspaceClipboardTransfer(
    () => target.doc,
    () => ({ internFont: () => 1, measureText: measure }),
  );
  const result = await pasting.preparePaste(target.state, snapshot);
  expect(readSourceText).not.toHaveBeenCalled();
  expect(measure).toHaveBeenCalledTimes(1);
  const labelCopy = result.items
    .flatMap((item) => (item.kind === 'subtree' ? item.nodes : []))
    .find((node) => node.components.text);
  expect(labelCopy?.components.transform).toMatchObject({
    width: 213,
    height: 31,
  });
});

it('preserves fractional instance placement and definition geometry in the foreign component', async () => {
  const source = await documentState('fractional-source');
  const target = await documentState('fractional-target');
  const variant = createNode('frame');
  const set = wrapVariantInComponentSet(variant);
  const child = createNode('rect', {
    componentLayer: { id: componentLayerId('shape') },
  });
  child.name = 'Fractional shape';
  Object.assign(child.components.transform, { x: 2.25, width: 42.75 });
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: variant.components.transform,
  });
  Object.assign(instance.components.transform, { x: 33.375, y: 11.375 });
  const graph = source.page.sceneGraph;
  await source.doc.atomic('Fixture', () => {
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(child, variant.id, undefined, {
      preserveFractionalTransform: true,
    });
    graph.addNode(instance, null, undefined, {
      preserveFractionalTransform: true,
    });
  });
  const nodes = deepCloneSubtree(graph, instance.id, 'independent');
  const rootId = nodes[0]!.id;
  const snapshot = source.clipboard.capture(
    source.state,
    [{ kind: 'subtree', destinationParentId: null, rootId, nodes }],
    new Map([[rootId, instance.id]]),
  );
  await source.doc.destroy();
  const result = await target.clipboard.preparePaste(target.state, snapshot);
  const [item] = result.items;
  if (item?.kind !== 'subtree') throw Error('Expected a component subtree');
  expect
    .soft(item.nodes[0]!.components.transform)
    .toMatchObject({ x: 33.375, y: 11.375 });
  expect(
    item.nodes.find((node) => node.name === child.name)?.components.transform,
  ).toMatchObject({ x: 2.25, width: 42.75 });
});

it('keeps the size a Flex parent allocated to a directly copied instance after source close', async () => {
  const source = await documentState('fill-instance-source');
  const target = await documentState('fill-instance-target');
  const children = {
    flexLayout: {
      ...DEFAULT_FLEX_LAYOUT,
      direction: 'horizontal' as const,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      distribution: { mode: 'packed' as const, gap: 0 },
    },
  };
  const fill = {
    sizing: { horizontal: 'fill' as const, vertical: 'fixed' as const },
    participation: 'flow' as const,
    bounds: { horizontal: {}, vertical: {} },
  };
  const variant = createNode('frame', {
    children,
    transform: { width: 40, height: 20 },
  });
  const set = wrapVariantInComponentSet(variant);
  const rect = createNode('rect', {
    componentLayer: { id: componentLayerId('fill-rect') },
    layoutChild: fill,
    transform: { width: 40, height: 20 },
  });
  const row = createNode('frame', {
    children,
    transform: { width: 200, height: 20 },
  });
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: row.components.transform,
  });
  instance.components.layoutChild = fill;
  const graph = source.page.sceneGraph;
  await source.doc.atomic('Place Fill instance', () => {
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(rect, variant.id);
    graph.addNode(row);
    graph.addNode(instance, row.id);
  });
  const snapshot = copyRoots(source, [instance.id]);
  await source.doc.destroy();
  const result = await target.clipboard.preparePaste(target.state, snapshot);
  const [item] = result.items;
  if (item?.kind !== 'subtree') throw Error('Expected a materialized instance');
  expect(item.nodes[0]?.components.transform.width).toBe(200);
  expect(
    item.nodes.find((node) => node.type === 'rect')?.components.transform.width,
  ).toBe(200);
});

it('materializes a directly copied variant with its nearest source ancestor theme after close', async () => {
  const source = await documentState('variant-theme-source');
  const target = await documentState('variant-theme-target');
  const variant = createNode('frame');
  const set = wrapVariantInComponentSet(variant);
  const child = createNode('rect', {
    valueSources: { sources: { 'transform:width': { source: '{size}' } } },
  });
  const outer = createNode('frame', {
    themeOverrides: { overrides: { scheme: 'global' } },
  });
  const inner = createNode('frame', {
    themeOverrides: { overrides: { scheme: 'scoped' } },
  });
  const graph = source.page.sceneGraph;
  await source.doc.atomic('Fixture', () => {
    source.doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
    for (const [id, width] of [
      ['global', 20],
      ['scoped', 80],
    ] as const) {
      source.doc.tokenStore.addSet({
        id,
        name: id,
        tokens: {
          [id]: {
            id: parseTokenId(id),
            path: 'size',
            name: 'Size',
            type: 'sizing',
            value: { type: 'sizing', source: width + 'px' },
          },
        },
      });
    }
    for (const id of ['global', 'scoped']) {
      source.doc.tokenThemeStore.createTokenTheme({
        id,
        name: id,
        groupId: 'scheme',
        sets: ['global', 'scoped'].map((setId) => ({
          setId,
          status: setId === id ? 'enabled' : 'disabled',
        })),
      });
    }
    source.doc.tokenThemeStore.selectTokenTheme('scheme', 'global');
    graph.addNode(outer);
    graph.addNode(inner, outer.id);
    graph.addNode(set, inner.id);
    graph.addNode(variant, set.id);
    graph.addNode(child, variant.id);
  });
  const snapshot = source.clipboard.capture(
    source.state,
    [{ kind: 'variant', componentSetId: set.id, variantId: variant.id }],
    new Map(),
  );
  await source.doc.destroy();
  const result = await target.clipboard.preparePaste(target.state, snapshot);
  const [item] = result.items;
  if (item?.kind !== 'subtree') throw Error('Expected a component subtree');
  expect(
    item.nodes.find((node) => node.type === 'rect')?.components.transform.width,
  ).toBe(80);
});

function copyRoots(
  source: ReturnType<typeof bindDocument>,
  ids: string[],
  metrics?: TextLayoutMetricsProvider,
) {
  const graph = source.page.sceneGraph;
  const originals = new Map<string, string>();
  const items = deepCloneForest(graph, ids, 'independent').map(
    (nodes, index) => {
      const originalId = ids[index]!;
      const descendants = [
        graph.getNode(originalId)!,
        ...graph.getDescendants(originalId),
      ];
      nodes.forEach((node, index) =>
        originals.set(node.id, descendants[index]!.id),
      );
      return {
        kind: 'subtree' as const,
        rootId: nodes[0]!.id,
        nodes,
        destinationParentId: null,
      };
    },
  );
  return createWorkspaceClipboardTransfer(
    () => source.doc,
    () => metrics ?? null,
  ).capture(source.state, items, originals);
}

it.each(['inner-first', 'outer-first'] as const)(
  'keeps physically nested master definitions in sibling order (%s)',
  async (order) => {
    const source = await documentState('overlapping-masters');
    const graph = source.page.sceneGraph;
    const innerVariant = createNode('frame');
    const inner = wrapVariantInComponentSet(innerVariant);
    const outerVariant = createNode('frame');
    const outer = wrapVariantInComponentSet(outerVariant);
    const before = createNode('rect');
    const after = createNode('rect');
    await source.doc.atomic('Place overlapping component definitions', () => {
      graph.addNode(outer);
      graph.addNode(outerVariant, outer.id);
      graph.addNode(before, outerVariant.id);
      graph.addNode(inner, outerVariant.id);
      graph.addNode(innerVariant, inner.id);
      graph.addNode(after, outerVariant.id);
    });
    const variants = [
      {
        kind: 'variant' as const,
        componentSetId: inner.id,
        variantId: innerVariant.id,
      },
      {
        kind: 'variant' as const,
        componentSetId: outer.id,
        variantId: outerVariant.id,
      },
    ];
    if (order === 'outer-first') variants.reverse();
    const frozen = freezeClipboardSource(
      source.doc,
      source.page.id,
      graph,
      variants,
      new Map(),
    );
    expect(frozen.componentNodes).toHaveLength(6);
    await source.doc.destroy();
    const restored = await frozenClipboardWorkspace(frozen);
    try {
      expect(restored.graph.getChildIds(outerVariant.id)).toEqual([
        before.id,
        inner.id,
        after.id,
      ]);
      expect(restored.graph.getChildIds(inner.id)).toEqual([innerVariant.id]);
    } finally {
      await restored.doc.destroy();
    }
  },
);

it.each([false, true])(
  'preserves an orphaned component reference after its IDs are reused (replacement co-selected: %s)',
  async (withReplacement) => {
    const source = await documentState('orphaned-reference', 'yjs');
    const target = await documentState('orphaned-reference-target');
    const library = source.doc.addPage('Original library');
    const variant = createNode('frame');
    const master = wrapVariantInComponentSet(variant);
    const instance = createInstanceNode({
      componentSetId: master.id,
      variantId: variant.id,
      transform: variant.components.transform,
    });
    await source.doc.atomic('Add original master and instance', () => {
      const graph = source.doc.getPage(library)!.sceneGraph;
      graph.addNode(master);
      graph.addNode(variant, master.id);
      source.page.sceneGraph.addNode(instance);
    });
    source.doc.removePage(library);
    const replacementPage = withReplacement
      ? source.page.id
      : source.doc.addPage('Other library');
    await source.doc.atomic('Import colliding component', () => {
      const graph = source.doc.getPage(replacementPage)!.sceneGraph;
      graph.addNode(master);
      graph.addNode(variant, master.id);
    });
    expect(
      source.doc.componentIndex.resolveComponentSet({
        pageId: source.page.id,
        nodeId: master.id,
      }),
    ).toBeUndefined();

    const snapshot = copyRoots(
      source,
      withReplacement ? [master.id, instance.id] : [instance.id],
    );
    const authored = await source.clipboard.preparePaste(
      source.state,
      snapshot,
    );
    const last = authored.items.at(-1);
    expect(
      last?.kind === 'subtree' && last.nodes[0]?.components.instance,
    ).toBeTruthy();
    await source.doc.destroy();
    await expect(
      target.clipboard.preparePaste(target.state, snapshot),
    ).rejects.toThrow('Copied component variant is unavailable');
  },
);

it.each(['property', 'root override'])(
  'pastes the nested %s selected by a swapped component after closing its source',
  async (kind) => {
    const source = await documentState('nested-swap-source');
    const target = await documentState('nested-swap-target');
    const graph = source.page.sceneGraph;
    const family = () => {
      const variant = createNode('frame');
      const set = wrapVariantInComponentSet(variant);
      const instance = () =>
        createInstanceNode({
          componentSetId: set.id,
          variantId: variant.id,
          transform: variant.components.transform,
        });
      return { variant, set, instance };
    };
    const outer = family(),
      authored = family(),
      replacement = family();
    const chosen = family(),
      fallback = family();
    outer.set.components.componentPropertyDefs = {
      definitions: [
        {
          id: 'slot',
          name: 'Slot',
          type: 'instanceSwap',
          defaultValue: replacement.set.id,
        },
      ],
    };
    authored.set.components.componentPropertyDefs = {
      definitions: [
        { id: 'detail', name: 'Detail', type: 'text', defaultValue: '' },
      ],
    };
    replacement.set.components.componentPropertyDefs = {
      definitions: [
        {
          id: 'detail',
          name: 'Detail',
          type: 'instanceSwap',
          defaultValue: fallback.set.id,
        },
      ],
    };
    const nested = authored.instance();
    nested.components.componentLayer = { id: componentLayerId('nested') };
    nested.components.componentPropertyRefs = { mainComponent: 'slot' };
    if (kind === 'property')
      nested.components.componentProperties = {
        values: { detail: chosen.set.id },
      };
    else
      nested.components.instanceOverrides = {
        properties: [
          {
            layerPath: [],
            property: {
              kind: 'component-field',
              component: 'componentProperties',
              path: ['values', 'detail'],
            },
            value: { kind: 'value', value: chosen.set.id },
          },
        ],
      };
    const inner = fallback.instance();
    inner.components.componentLayer = { id: componentLayerId('inner') };
    inner.components.componentPropertyRefs = { mainComponent: 'detail' };
    const root = outer.instance();
    await source.doc.atomic('Place nested swap', () => {
      for (const { set, variant } of [
        outer,
        authored,
        replacement,
        chosen,
        fallback,
      ]) {
        graph.addNode(set);
        graph.addNode(variant, set.id);
      }
      for (const [definition, name] of [
        [chosen, 'Chosen artwork'],
        [fallback, 'Fallback artwork'],
      ] as const) {
        const artwork = createNode('rect', {
          componentLayer: { id: componentLayerId('art') },
        });
        artwork.name = name;
        graph.addNode(artwork, definition.variant.id);
      }
      graph.addNode(nested, outer.variant.id);
      graph.addNode(inner, replacement.variant.id);
      graph.addNode(root);
    });
    const snapshot = copyRoots(source, [root.id]);
    await source.doc.destroy();
    const { items } = await target.clipboard.preparePaste(
      target.state,
      snapshot,
    );
    const artwork = items.flatMap((item) =>
      item.kind === 'subtree'
        ? item.nodes.filter((node) => node.type === 'rect')
        : [],
    );
    expect(artwork.map((node) => node.name)).toEqual(['Chosen artwork']);
  },
);

it('copies a variant clip only on its own occurrence when pages share variant IDs', async () => {
  const source = await documentState('clip-source', 'yjs');
  const target = await documentState('clip-target');
  const library = source.doc.getPage(source.doc.addPage('Library'))!.sceneGraph;
  const graph = source.page.sceneGraph;
  const outer = createNode('frame', { children: { clipContent: true } });
  const inner = createNode('frame', { children: { clipContent: false } });
  inner.id = outer.id;
  const card = wrapVariantInComponentSet(outer);
  const leaf = wrapVariantInComponentSet(inner);
  const nested = createInstanceNode({
    componentSetId: leaf.id,
    variantId: inner.id,
    transform: { ...inner.components.transform, x: 80 },
  });
  nested.components.componentLayer = { id: componentLayerId('nested') };
  const instance = createInstanceNode({
    componentSetId: card.id,
    variantId: outer.id,
    transform: outer.components.transform,
  });
  await source.doc.atomic('Clipped component', () => {
    library.addNode(leaf);
    library.addNode(inner, leaf.id);
    library.addNode(
      createNode('rect', {
        componentLayer: { id: componentLayerId('art') },
        transform: { x: 30, width: 10, height: 10 },
      }),
      inner.id,
    );
    graph.addNode(card);
    graph.addNode(outer, card.id);
    graph.addNode(nested, outer.id);
    graph.addNode(instance);
  });
  const snapshot = copyRoots(source, [instance.id]);
  const { items } = await target.clipboard.preparePaste(target.state, snapshot);
  const item = items[0];
  if (item?.kind !== 'subtree')
    throw Error('Expected the materialized instance');
  expect(item.nodes.filter((node) => node.type === 'rect')).toHaveLength(1);
  expect(
    item.nodes.filter((node) => node.components.children?.clipContent),
  ).toHaveLength(1);
});

it('retains page-local Yjs masters when the process default has switched to compact', async () => {
  const source = await documentState('page-local-masters', 'yjs');
  const target = await documentState('page-local-masters-target');
  const library = source.doc.getPage(source.doc.addPage('Other library'))!;
  const variant = createNode('frame');
  const master = wrapVariantInComponentSet(variant);
  const outerVariant = createNode('frame');
  const outer = wrapVariantInComponentSet(outerVariant);
  const makeInstance = (componentSetId: string, variantId: string) =>
    createInstanceNode({
      componentSetId,
      variantId,
      transform: variant.components.transform,
    });
  const local = makeInstance(master.id, variant.id);
  const foreign = makeInstance(outer.id, outerVariant.id);
  await source.doc.atomic('Place two page-local component families', () => {
    for (const [page, name] of [
      [source.page, 'Local artwork'],
      [library, 'Library artwork'],
    ] as const) {
      const graph = page.sceneGraph;
      graph.addNode(master);
      graph.addNode(variant, master.id);
      const art = createNode('rect', {
        componentLayer: { id: componentLayerId('art') },
      });
      art.name = name;
      graph.addNode(art, variant.id);
    }
    const nested = makeInstance(master.id, variant.id);
    nested.components.componentLayer = { id: componentLayerId('nested') };
    library.sceneGraph.addNode(outer);
    library.sceneGraph.addNode(outerVariant, outer.id);
    library.sceneGraph.addNode(nested, outerVariant.id);
    source.page.sceneGraph.addNode(local);
    source.page.sceneGraph.addNode(foreign);
  });
  const snapshot = copyRoots(source, [local.id, foreign.id]);
  await source.doc.destroy();
  const previous = defaultWorkspaceBackend();
  try {
    configureWorkspaceBackend('compact');
    const result = await target.clipboard.preparePaste(target.state, snapshot);
    expect(
      result.items.map(
        (item) =>
          item.kind === 'subtree' &&
          item.nodes
            .filter((node) => node.type === 'rect')
            .map((node) => node.name),
      ),
    ).toEqual([['Local artwork'], ['Library artwork']]);
  } finally {
    configureWorkspaceBackend(previous);
  }
});

it.each(['override', 'co-selected master'] as const)(
  'retains the measured label and following Flex sibling with %s after source close',
  async (scenario) => {
    const source = await documentState('measured-label-source');
    const target = await documentState('measured-label-target');
    const variant = createNode('frame', {
      transform: { width: 100, height: 150 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'vertical',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          padding: { top: 0, bottom: 0, left: 0, right: 0 },
          distribution: { mode: 'packed', gap: 5 },
        },
      },
    });
    const set = wrapVariantInComponentSet(variant);
    const path = componentLayerId('label');
    const label = createNode(
      'text',
      {
        transform: { width: 100, height: 10 },
        componentLayer: { id: path },
      },
      { content: { textContent: 'A label that wraps on the source canvas.' } },
    );
    label.components.text!.autoResize =
      scenario === 'override' ? 'fixed' : 'auto-height';
    const sibling = createNode('rect', {
      transform: { width: 20, height: 10 },
      componentLayer: { id: componentLayerId('sibling') },
    });
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: variant.components.transform,
    });
    if (scenario === 'override')
      instance.components.instanceOverrides = {
        properties: [
          {
            layerPath: [path],
            property: {
              kind: 'component-field',
              component: 'text',
              path: ['autoResize'],
            },
            value: { kind: 'value', value: 'auto-height' },
          },
        ],
      };
    await source.doc.atomic('Layout fixture', () => {
      const graph = source.page.sceneGraph;
      graph.addNode(set);
      graph.addNode(variant, set.id);
      graph.addNode(label, variant.id);
      graph.addNode(sibling, variant.id);
      graph.addNode(instance);
    });
    const snapshot = copyRoots(
      source,
      scenario === 'override' ? [instance.id] : [set.id, instance.id],
    );
    await source.doc.destroy();
    const { items } = await createWorkspaceClipboardTransfer(
      () => target.doc,
      () => ({
        internFont: () => 1,
        measureText: ({ revision, boxWidth }) => ({
          revision,
          logicalSize: { width: boxWidth, height: 60 },
          firstLine: { blockSize: 20, baselineFromTop: 14 },
        }),
      }),
    ).preparePaste(target.state, snapshot);
    const item = items.at(-1);
    if (item?.kind !== 'subtree')
      throw Error('Expected the materialized occurrence');
    expect(
      item.nodes.find((node) => node.type === 'text')?.components.transform,
    ).toMatchObject({ width: 100, height: 60 });
    expect(
      item.nodes.find((node) => node.type === 'rect')?.components.transform.y,
    ).toBe(65);
  },
);

it.each([
  { withMaster: false, edit: 'insert' },
  { withMaster: true, edit: 'insert' },
  { withMaster: false, edit: 'delete' },
])(
  'tracks the highlighted word after a source $edit (master copied: $withMaster)',
  async ({ withMaster, edit }) => {
    const source = await documentState('range-source');
    const target = await documentState('range-target');
    const graph = source.page.sceneGraph;
    const variant = createNode('frame');
    const set = wrapVariantInComponentSet(variant);
    const path = componentLayerId('label');
    const label = createNode(
      'text',
      { componentLayer: { id: path } },
      {
        content: { textContent: 'old blue sky' },
      },
    );
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: variant.components.transform,
    });
    const blue = solidFill({ r: 0, g: 0, b: 1, a: 1 });
    await source.doc.atomic('Range fixture', () => {
      graph.addNode(set);
      graph.addNode(variant, set.id);
      graph.addNode(label, variant.id);
      const doc = graph.getNode(label.id)!.components.text!.doc;
      const range = captureTextRange(doc, { from: 5, to: 9 });
      instance.components.instanceOverrides = {
        properties: [
          {
            layerPath: [path],
            property: { kind: 'text-field', field: 'fills', range },
            value: { kind: 'value', value: [blue] },
          },
        ],
      };
      graph.addNode(instance);
      const paragraph = doc.get(0);
      const run = paragraph instanceof Y.XmlElement && paragraph.get(0);
      if (!(run instanceof Y.XmlText)) throw Error('Expected source text');
      if (edit === 'delete') run.delete(4, 4);
      else run.insert(0, 'prefix ');
    });
    const snapshot = copyRoots(
      source,
      withMaster ? [set.id, instance.id] : [instance.id],
    );
    await source.doc.destroy();
    const result = await target.clipboard.preparePaste(target.state, snapshot);
    const item = result.items.at(-1);
    if (item?.kind !== 'subtree')
      throw Error('Expected the materialized instance');
    const text = item.nodes.find((node) => node.components.text)?.components
      .text;
    if (!text) throw Error('Expected copied text');
    const runs: { text: string; marks?: unknown[] }[] = textFragmentToPmJson(
      text.doc,
    ).content[0].content;
    expect(runs.map((run) => run.text).join('')).toBe(
      edit === 'delete' ? 'old  sky' : 'prefix old blue sky',
    );
    const blueMark = expect.objectContaining({
      type: 'fills',
      attrs: expect.objectContaining({
        value: [expect.objectContaining({ paint: blue.paint })],
      }),
    });
    if (edit === 'insert')
      expect(runs.find((run) => run.text === 'blue')?.marks).toContainEqual(
        blueMark,
      );
    for (const run of runs.filter((run) => run.text !== 'blue'))
      expect(run.marks ?? []).not.toContainEqual(blueMark);
  },
);

it.each([false, true])(
  'hydrates only the referenced Compact component page (library: %s)',
  async (remote) => {
    const seed = await documentState('lazy-page-fixture');
    const untouched = seed.page.id;
    const active = seed.doc.addPage('Canvas');
    const library = seed.doc.addPage('Library');
    const variant = createNode('frame');
    const set = wrapVariantInComponentSet(variant);
    set.components.componentPropertyDefs = {
      definitions: [
        { id: 'label', type: 'text', name: 'Label', defaultValue: 'Button' },
      ],
    };
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: variant.components.transform,
    });
    instance.components.componentProperties = { values: { label: 'Buy now' } };
    await seed.doc.atomic('Page fixture', () => {
      seed.page.sceneGraph.addNode(createNode('rect'));
      const graph = seed.doc.getPage(remote ? library : active)!.sceneGraph;
      graph.addNode(set);
      graph.addNode(variant, set.id);
      seed.doc.getPage(active)!.sceneGraph.addNode(instance);
    });
    const doc = await WorkspaceDoc.createCompactFromWorkspace(seed.doc, {
      eagerPages: false,
      firstPageId: active,
    });
    const source = bindDocument(doc, doc.getPage(active)!);
    const compact = doc.compactDocument!;
    const ownerOf = vi.fn(compact.createNodePageLookup());
    vi.spyOn(compact, 'createNodePageLookup').mockReturnValue(ownerOf);
    expect(doc.getPage(untouched)!.isSceneGraphLoaded).toBe(false);
    expect(doc.getPage(library)!.isSceneGraphLoaded).toBe(false);
    const snapshot = copyRoots(source, [instance.id]);
    expect(ownerOf).not.toHaveBeenCalledWith('Buy now');
    expect(doc.getPage(untouched)!.isSceneGraphLoaded).toBe(false);
    expect(doc.getPage(library)!.isSceneGraphLoaded).toBe(remote);
    await doc.destroy();
    const target = await documentState('cold-page-target');
    const result = await target.clipboard.preparePaste(target.state, snapshot);
    const [item] = result.items;
    expect(
      item?.kind === 'subtree' && item.nodes[0]!.components.componentSet,
    ).toBeTruthy();
  },
);
