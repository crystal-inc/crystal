import { afterEach, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import {
  awaitWorkspaceActionsIdle,
  runWorkspaceAction,
  submitWorkspaceAction,
} from '@/features/editor/core/workspace/workspaceActions';

const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of documents.splice(0)) await doc.destroy();
});

it('serializes top-level UI edits, propagates a failure and keeps queued recovery in the history idle fence', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'ui-submission-order',
  });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const node = createNode('rect');
  page.sceneGraph.addNode(node);
  const order: string[] = [];
  let release!: () => void;
  const external = runWorkspaceAction(doc, 'External I/O', async () => {
    order.push('external');
    await new Promise<void>((resolve) => {
      release = resolve;
    });
  });
  while (!release) await Promise.resolve();
  const failed = submitWorkspaceAction(doc, 'Rejected UI edit', () => {
    order.push('failed');
    throw new Error('Host refused edit');
  });
  const failure = expect(failed).rejects.toThrow('Host refused edit');
  const recovery = submitWorkspaceAction(doc, 'Recover UI edit', (mutation) => {
    order.push('recovery');
    mutation
      .scene(page.id)
      .updateComponent(node.id, 'transform', { width: 250 });
  });
  let idle = false;
  const fence = awaitWorkspaceActionsIdle(doc).then(() => {
    idle = true;
  });
  await Promise.resolve();
  expect(idle).toBe(false);
  expect(order).toEqual(['external']);
  release();
  await external;
  await failure;
  await recovery;
  await fence;
  expect(order).toEqual(['external', 'failed', 'recovery']);
  expect(page.sceneGraph.getNode(node.id)?.components.transform.width).toBe(
    250,
  );
  expect(idle).toBe(true);
  await doc.undo.undoAsync();
  expect(page.sceneGraph.getNode(node.id)?.components.transform.width).toBe(
    100,
  );
});

it('does not wait for another document when a top-level UI action is submitted', async () => {
  const main = await WorkspaceTesting.open({ workspaceId: 'ui-main-wait' });
  const side = await WorkspaceTesting.open({ workspaceId: 'ui-side-free' });
  documents.push(main, side);
  let release!: () => void;
  const blocked = runWorkspaceAction(main, 'External I/O', async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
  });
  while (!release) await Promise.resolve();
  const page = side.getPages()[0]!;
  const node = createNode('rect');
  try {
    await submitWorkspaceAction(side, 'Side UI edit', (mutation) => {
      mutation.scene(page.id).addNode(node);
    });
    expect(page.sceneGraph.getNode(node.id)).toBeDefined();
    expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0);
  } finally {
    release();
    await blocked;
  }
});

it('preserves canonical nested-action refusal instead of silently admitting it as a UI action', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'ui-nested-guard' });
  documents.push(doc);
  await runWorkspaceAction(doc, 'Outer domain action', async () => {
    await expect(
      runWorkspaceAction(doc, 'Nested domain action', () => {}),
    ).rejects.toThrow('Nested domain action');
  });
  await awaitWorkspaceActionsIdle(doc);
  await submitWorkspaceAction(doc, 'Following UI action', () => {});
});
