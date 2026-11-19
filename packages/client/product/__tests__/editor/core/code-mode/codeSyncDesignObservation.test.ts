import { expect, it, vi } from 'vitest';
import { type CodeSyncDesign } from '@repo/api-contracts';
import { createTestNode } from '@repo/engine/testing';
import { decodeCompactWorkspaceCapture } from '@repo/workspace/migrations';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  observeCodeSyncDesigns,
  type CodeSyncDesignObservation,
} from '@/features/editor/core/code-mode/codeSyncDesignObservation';

it('batches descendant edits and detects only affected mappings, keeping a moved root linked', async () => {
  const document = await WorkspaceTesting.open({
    workspaceId: crypto.randomUUID(),
  });
  const page = document.getPages()[0]!;
  const secondPage = document.getPage(document.addPage('Other'))!;
  const graph = page.sceneGraph;
  const roots = Array.from({ length: 64 }, () => createTestNode('frame'));
  for (const root of roots) graph.addNode(root);
  const edited = roots[0]!;
  const moved = roots[1]!;
  const child = createTestNode('rect');
  graph.addNode(child, edited.id);
  const designs: CodeSyncDesign[] = roots.map(({ id }) => ({
    kind: 'node',
    pageId: page.id,
    nodeId: id,
  }));
  const received: (readonly CodeSyncDesignObservation[])[] = [];
  vi.useFakeTimers();
  const stop = observeCodeSyncDesigns(document, designs, (batch) =>
    received.push(batch),
  );
  try {
    vi.advanceTimersByTime(100);
    expect(received[0]).toHaveLength(64);
    const fingerprint = received[0]![1]!.designFingerprint;
    received.length = 0;

    graph.updateComponent(edited.id, 'transform', { x: 40 });
    const unrelated = createTestNode('frame');
    graph.addNode(unrelated);
    vi.advanceTimersByTime(100);
    expect(received).toEqual([]);

    graph.updateComponent(child.id, 'transform', { width: 48 });
    graph.updateComponent(child.id, 'transform', { height: 64 });
    graph.removeNode(moved.id);
    secondPage.sceneGraph.addNode(moved);
    vi.advanceTimersByTime(100);

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual([
      {
        design: designs[0],
        designFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      },
      {
        design: { kind: 'node', pageId: secondPage.id, nodeId: moved.id },
        designFingerprint: fingerprint,
      },
    ]);

    const childrenBeforeRemoval = received[0]![0]!.designFingerprint;
    graph.removeNode(child.id);
    vi.advanceTimersByTime(100);
    expect(received[1]).toHaveLength(1);
    expect(received[1]![0]!.designFingerprint).not.toBe(childrenBeforeRemoval);
  } finally {
    stop();
    vi.useRealTimers();
    await document.destroy();
  }
});

it('rechecks an existing stable ID when its destination page loads lazily', async () => {
  const workspaceId = crypto.randomUUID();
  const authored = await WorkspaceTesting.openCompact({ workspaceId });
  const pageId = authored.getPages()[0]!.id;
  const destinationId = authored.addPage('Destination');
  const frame = createTestNode('frame');
  await authored.atomic('Author', () => {
    authored.getPage(destinationId)!.sceneGraph.addNode(frame);
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const snapshot = decodeCompactWorkspaceCapture(
    authored.captureSnapshot().update,
  ).committed;
  await authored.destroy();

  const document = await WorkspaceTesting.openCompact({
    workspaceId,
    compact: { snapshot, eagerPages: false, firstPageId: pageId },
  });
  const destination = document.getPage(destinationId)!;
  expect(destination.isSceneGraphLoaded).toBe(false);
  const changes: CodeSyncDesignObservation[] = [];
  vi.useFakeTimers();
  const stop = observeCodeSyncDesigns(
    document,
    [{ kind: 'node', pageId, nodeId: frame.id }],
    (batch) => changes.push(...batch),
  );
  try {
    vi.advanceTimersByTime(100);
    expect(destination.isSceneGraphLoaded).toBe(false);
    expect(changes).toEqual([]);

    const graph = destination.sceneGraph;
    vi.advanceTimersByTime(100);
    const relocated = changes.at(-1)!;
    expect(relocated.design).toEqual({
      kind: 'node',
      pageId: destinationId,
      nodeId: frame.id,
    });
    expect(relocated.designFingerprint).not.toBeNull();
    graph.updateComponent(frame.id, 'transform', { width: 92 });
    vi.advanceTimersByTime(100);
    expect(changes.at(-1)?.designFingerprint).not.toBe(
      relocated.designFingerprint,
    );
  } finally {
    stop();
    vi.useRealTimers();
    await document.destroy();
  }
});
