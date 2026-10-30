import { afterEach, expect, it } from 'vitest';
import { createNode, createInstanceNode } from '@repo/engine/nodes';
import {
  concatAffine,
  nodeLocalAffine,
  nodeWorldAffine,
} from '@repo/engine/geometry';
import { uniformValue } from '@repo/shared';
import { parseTokenId } from '@repo/engine/tokens';
import { deepCloneSubtree, componentLayerId } from '@repo/engine/scene';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import {
  WorkspaceDoc,
  WorkspaceActionRunner,
  setPropertySource,
} from '@repo/workspace';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { createWorkspaceClipboardTransfer } from '@/features/editor/core/clipboard/createWorkspaceClipboardTransfer';

const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of documents.splice(0)) await doc.destroy();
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
  return {
    doc,
    page,
    state,
    clipboard: createWorkspaceClipboardTransfer(() => doc),
  };
}

async function copiedImage() {
  const source = await documentState('atomic-copy-source');
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const node = createNode('rect', {
    transform: { x: 10, y: 20, width: 80, height: 60, rotation: 0 },
    fills: {
      fills: [
        {
          paint: {
            type: 'image',
            imageHash: 'contested-resource',
            scaleMode: 'fill',
          },
          opacity: 1,
          visible: true,
        },
      ],
    },
  });
  await source.doc.atomic('Fixture', () => {
    source.doc.addImage('contested-resource', bytes);
    source.page.sceneGraph.addNode(node);
  });
  const nodes = deepCloneSubtree(
    source.page.sceneGraph,
    node.id,
    'independent',
  );
  const snapshot = source.clipboard.capture(
    source.state,
    [
      {
        kind: 'subtree',
        destinationParentId: null,
        rootId: nodes[0]!.id,
        nodes,
      },
    ],
    new Map([[nodes[0]!.id, node.id]]),
  );
  await source.doc.destroy();
  expect(() => source.doc.tokenStore).toThrow();
  return { snapshot, bytes };
}

it('refuses a resource conflict introduced by another production action after preparation and before the captured commit', async () => {
  const { snapshot } = await copiedImage();
  const target = await documentState('queued-paste-target');
  const prepared = await target.clipboard.preparePaste(target.state, snapshot);
  const conflictingBytes = new Uint8Array([9, 8, 7]);
  await runWorkspaceAction(target.doc, 'Earlier action', () => {
    target.doc.addImage('contested-resource', conflictingBytes);
  });
  await expect(
    target.state.commit('Paste', (graph) => {
      prepared.stageResources();
      graph.addNode(
        createNode('rect', {
          transform: { x: 30, y: 40, width: 80, height: 60, rotation: 0 },
        }),
      );
    }),
  ).rejects.toThrow("Conflicting image resource 'contested-resource'");
  expect(target.doc.getImage('contested-resource')).toEqual(conflictingBytes);
  expect(target.page.sceneGraph.getAllNodes().size).toBe(0);
});

it('rolls back staged resource bytes and an earlier inserted node after a real canonical scene write fails', async () => {
  const { snapshot } = await copiedImage();
  const target = await documentState('rollback-paste-target');
  const prepared = await target.clipboard.preparePaste(target.state, snapshot);
  const corruptPolygon = createNode('polygon');
  corruptPolygon.components.radialShape!.pointCount = 0;
  await expect(
    target.state.commit('Paste', (graph) => {
      prepared.stageResources();
      graph.addNode(
        createNode('rect', {
          transform: { x: 30, y: 40, width: 80, height: 60, rotation: 0 },
        }),
      );
      graph.addNode(corruptPolygon);
    }),
  ).rejects.toThrow();
  expect(target.doc.getImage('contested-resource')).toBeNull();
  expect(target.page.sceneGraph.getAllNodes().size).toBe(0);
});

it('reuses identical resource bodies on repeated paste without another resource update', async () => {
  const { snapshot, bytes } = await copiedImage();
  const target = await documentState('repeat-paste-target');
  const encodedUpdates: number[] = [];
  target.doc.ydoc.on('update', (update: Uint8Array) => {
    encodedUpdates.push(update.byteLength);
  });
  const first = await target.clipboard.preparePaste(target.state, snapshot);
  await target.state.commit('Paste resource', () => first.stageResources());
  expect(target.doc.getImage('contested-resource')).toEqual(bytes);
  expect(encodedUpdates.length).toBeGreaterThan(0);
  encodedUpdates.length = 0;
  const repeat = await target.clipboard.preparePaste(target.state, snapshot);
  await target.state.commit('Repeat resource', () => repeat.stageResources());
  expect(target.doc.getImage('contested-resource')).toEqual(bytes);
  expect(encodedUpdates).toEqual([]);
});

it('leaves an identical existing body untouched for authored same-workspace paste', async () => {
  const { snapshot, bytes } = await copiedImage();
  const reopened = await documentState('atomic-copy-source');
  await reopened.doc.atomic('Existing resource', () =>
    reopened.doc.addImage('contested-resource', bytes),
  );
  const encodedUpdates: number[] = [];
  reopened.doc.ydoc.on('update', (update: Uint8Array) => {
    encodedUpdates.push(update.byteLength);
  });
  const prepared = await reopened.clipboard.preparePaste(
    reopened.state,
    snapshot,
  );
  await reopened.state.commit('Authored paste resource', () =>
    prepared.stageResources(),
  );
  expect(encodedUpdates).toEqual([]);
  expect(reopened.doc.getImage('contested-resource')).toEqual(bytes);
});

it('transfers canonical border and shadow composite fanout as owned literals after source close', async () => {
  const source = await documentState('composite-copy-source');
  const target = await documentState('composite-copy-target');
  const node = createNode('rect', {
    strokes: {
      strokes: [
        {
          referenceId: 'outline',
          paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
          weight: uniformValue(1),
          opacity: 0.8,
          position: 'inside',
          visible: true,
          dashPattern: [],
          dashCap: 'butt',
        },
      ],
    },
    effects: {
      effects: [
        {
          referenceId: 'shadow',
          type: 'dropShadow',
          color: { r: 0, g: 0, b: 0, a: 1 },
          offset: { x: 0, y: 1 },
          radius: 2,
          spread: 0,
          visible: true,
        },
      ],
    },
  });
  await source.doc.atomic('Fixture', () => {
    source.doc.tokenStore.setBaseFontSize(20);
    source.doc.tokenStore.addSet({
      id: 'composite',
      name: 'Composite',
      tokens: {},
    });
    for (const token of [
      {
        id: parseTokenId('border'),
        name: 'Border',
        path: 'border',
        type: 'stroke' as const,
        value: {
          type: 'stroke' as const,
          parts: { color: '#ff0000ff', width: '0.5rem', style: 'solid' },
        },
      },
      {
        id: parseTokenId('shadow'),
        name: 'Shadow',
        path: 'shadow',
        type: 'shadow' as const,
        value: {
          type: 'shadow' as const,
          parts: [
            {
              type: 'innerShadow' as const,
              color: '#0000ffff',
              x: '0.25rem',
              y: '2px',
              blur: '0.5rem',
              spread: '-1px',
            },
            {
              type: 'dropShadow' as const,
              color: '#ff000080',
              x: '3px',
              y: '4px',
              blur: '5px',
              spread: '0px',
            },
          ],
        },
      },
    ])
      source.doc.tokenStore.setToken('composite', token.id, token);
    source.page.sceneGraph.addNode(node);
  });
  const runner = new WorkspaceActionRunner(source.doc);
  for (const [property, path] of [
    ['border.all', 'border'],
    ['effect.boxShadow', 'shadow'],
  ] as const) {
    const applied = await runner.run('Bind composite', (mutation) =>
      setPropertySource(source.doc, mutation, {
        pageId: source.page.id,
        sceneTarget: { kind: 'node', nodeId: node.id },
        bindingTarget: { kind: 'composite', property },
        authoredSource: `{${path}}`,
      }),
    );
    expect(applied.ok && applied.value.ok).toBe(true);
  }
  const before = source.doc.captureSnapshot().update;
  const nodes = deepCloneSubtree(
    source.page.sceneGraph,
    node.id,
    'independent',
  );
  const snapshot = source.clipboard.capture(
    source.state,
    [
      {
        kind: 'subtree',
        rootId: nodes[0]!.id,
        nodes,
        destinationParentId: null,
      },
    ],
    new Map([[nodes[0]!.id, node.id]]),
  );
  expect(source.doc.captureSnapshot().update).toEqual(before);
  await source.doc.destroy();
  const prepared = await target.clipboard.preparePaste(target.state, snapshot);
  const item = prepared.items[0]!;
  if (item.kind !== 'subtree') throw new Error('Expected ordinary subtree');
  await target.state.commit('Paste composite', (graph) => {
    prepared.stageResources();
    graph.addNode(item.nodes[0]!);
  });
  const pasted = target.page.sceneGraph.getNode(item.rootId)!;
  expect(pasted.components.valueSources).toBeUndefined();
  expect(pasted.components.strokes?.strokes).toMatchObject([
    {
      weight: uniformValue(10),
      paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
      opacity: 0.8,
      position: 'inside',
    },
  ]);
  expect(pasted.components.effects?.effects).toMatchObject([
    {
      type: 'innerShadow',
      offset: { x: 5, y: 2 },
      radius: 10,
      spread: -1,
      color: { r: 0, g: 0, b: 1, a: 1 },
    },
    {
      type: 'dropShadow',
      offset: { x: 3, y: 4 },
      radius: 5,
      spread: 0,
      color: { r: 1, g: 0, b: 0 },
    },
  ]);
});

it.each([0, 37, 90])(
  'preserves instance content when copying a source rotated by %s degrees to another workspace',
  async (rotation) => {
    const source = await documentState('rotation-copy-source');
    const target = await documentState('rotation-copy-target');
    const variant = createNode('frame', {
      transform: { x: 40, y: 70, width: 120, height: 80, rotation: 0 },
    });
    const set = wrapVariantInComponentSet(variant);
    const child = createNode('rect', {
      transform: { x: 7, y: 9, width: 30, height: 20, rotation: -20 },
      componentLayer: { id: componentLayerId('rotated-source-child') },
    });
    child.name = 'Preserved child';
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: { x: 300, y: 400, width: 120, height: 80, rotation: 25 },
    });
    await source.doc.atomic('Source fixture', () => {
      const graph = source.page.sceneGraph;
      graph.addNode(set);
      graph.addNode(variant, set.id);
      graph.addNode(child, variant.id);
      graph.addNode(instance);
      graph.updateComponent(variant.id, 'transform', {
        x: 15,
        y: 30,
        rotation,
      });
    });
    const nodes = deepCloneSubtree(
      source.page.sceneGraph,
      instance.id,
      'independent',
    );
    const snapshot = source.clipboard.capture(
      source.state,
      [
        {
          kind: 'subtree',
          destinationParentId: null,
          rootId: nodes[0]!.id,
          nodes,
        },
      ],
      new Map([[nodes[0]!.id, instance.id]]),
    );
    await source.doc.destroy();
    const prepared = await target.clipboard.preparePaste(
      target.state,
      snapshot,
    );
    await target.state.commit('Paste component', (graph) => {
      prepared.stageResources();
      for (const item of prepared.items) {
        if (item.kind !== 'subtree') throw new Error('Expected copied subtree');
        for (const node of item.nodes) graph.addNode(node, node.parentId);
      }
    });
    const graph = target.page.sceneGraph;
    const pastedChild = [...graph.getAllNodes().values()].find(
      (node) => node.name === child.name,
    )!;
    expect(pastedChild).toBeDefined();
    const pastedContents = [...graph.getAllNodes().values()].find(
      (node) => node.name === 'Contents',
    )!;
    expect(pastedContents).toBeDefined();
    const contentsWorld = nodeWorldAffine(graph, pastedContents.id);
    const instanceWorld = nodeLocalAffine(instance);
    for (const key of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
      expect(contentsWorld[key]).toBeCloseTo(instanceWorld[key], 8);
    }
    const expected = concatAffine(
      nodeLocalAffine(instance),
      nodeLocalAffine(child),
    );
    const actual = nodeWorldAffine(graph, pastedChild.id);
    for (const key of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
      expect(actual[key]).toBeCloseTo(expected[key], 8);
    }
  },
);
