import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { createWorkspaceUpdateParts } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import {
  applyWorkspaceUpdateInParts,
  pendingWorkspaceUpdate,
  WorkspaceDestroyedDuringApplyError,
} from '@/features/editor/core/workspace/applyWorkspaceUpdateInParts';

const commit = { generation: 1, serverSequence: 6, stateHash: `sha256:${'b'.repeat(64)}` };

it('stops a write whose document is destroyed while it integrates, rejecting it', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'parted-destroyed' });
  const writer = await WorkspaceTesting.openFromUpdate(
    { workspaceId: 'parted-destroyed-writer' },
    Y.encodeStateAsUpdate(doc.ydoc),
  );
  const vector = Y.encodeStateVector(writer.ydoc);
  const writerGraph = writer.getPages()[0]!.sceneGraph;
  writerGraph.batchUpdate(() => {
    for (let i = 0; i < 2000; i++)
      writerGraph.addNode({ ...createTestNode('rect'), id: `agent-${i}` });
  });
  const graph = doc.getPages()[0]!.sceneGraph;
  let changes = 0;
  const firstChange = new Promise<void>((resolve) =>
    graph.subscribeAll(() => {
      changes += 1;
      resolve();
    }),
  );
  const applied: string[] = [];
  const apply = applyWorkspaceUpdateInParts({
    document: doc,
    parts: createWorkspaceUpdateParts(doc.ydoc, Y.encodeStateAsUpdate(writer.ydoc, vector)),
    origin: {},
    commit,
    applied: () => applied.push('applied'),
  });
  try {
    await firstChange;
    expect(pendingWorkspaceUpdate(doc)).toBe(apply.done);
    const seen = changes;
    await doc.destroy();
    await expect(apply.done).rejects.toBeInstanceOf(WorkspaceDestroyedDuringApplyError);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(changes).toBe(seen);
    expect(applied).toEqual([]);
    expect(pendingWorkspaceUpdate(doc)).toBeUndefined();
  } finally {
    await writer.destroy();
  }
});
