import { expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import {
  getWorkspaceCollaboration,
  releaseWorkspaceCollaboration,
} from '@/features/editor/core/workspace/collaboration/documentPresence';
import {
  runWorkspaceAction,
  submitWorkspaceAction,
} from '@/features/editor/core/workspace/workspaceActions';

it('keeps the admitted authored gesture when another view starts a gesture while its command is queued', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const node = createNode('rect');
  page.sceneGraph.addNode(node);
  const collaboration = getWorkspaceCollaboration(doc);
  let unblock!: () => void;
  let entered!: () => void;
  const gate = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const blocked = runWorkspaceAction(doc, 'Earlier command', async () => {
    entered();
    await gate;
  });
  await started;
  const releaseFirst = collaboration
    .getView('first-view')
    .beginAuthoredCommit('first-gesture');
  const associations: unknown[] = [];
  const observe = (_update: Uint8Array, origin: unknown) => {
    associations.push(
      collaboration.captureQueuedUpdate('captured-canonical-update', origin),
    );
  };
  doc.ydoc.on('update', observe);
  const queued = submitWorkspaceAction(
    doc,
    'Queued property edit',
    (mutation) => {
      mutation
        .scene(page.id)
        .updateComponent(node.id, 'appearance', { opacity: 0.5 });
    },
  );
  const releaseSecond = collaboration
    .getView('second-view')
    .beginAuthoredCommit('second-gesture');
  try {
    unblock();
    await blocked;
    await queued;
    expect(associations).toEqual([
      { viewId: 'first-view', gestureId: 'first-gesture' },
    ]);
  } finally {
    releaseSecond();
    releaseFirst();
    doc.ydoc.off('update', observe);
    releaseWorkspaceCollaboration(doc);
    await doc.destroy();
  }
});
