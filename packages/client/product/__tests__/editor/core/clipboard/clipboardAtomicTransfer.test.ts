import { afterEach, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';
import { WorkspaceDoc } from '@repo/workspace';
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
