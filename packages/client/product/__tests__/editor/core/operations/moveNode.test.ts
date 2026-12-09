import { describe, it, expect, beforeEach, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { createTestNode } from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';

// Partial: the workspace document imports other members of this module (e.g.
// `EditIntentRejectedError`), so only the two calls under test are replaced.
vi.mock('@repo/engine/operations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@repo/engine/operations')>()),
  moveNodePreservingWorldPosition: vi.fn(),
  pruneEmptyAncestors: vi.fn(() => []),
}));

import { moveNodePreservingWorldPosition } from '@repo/engine/operations';
import { moveNode } from '@/features/editor/core/operations/moveNode';

describe('moveNode (canonical)', () => {
  let graph: SceneGraph;
  let frameId: string;
  let rectId: string;
  let sectionId: string;

  beforeEach(async () => {
    vi.mocked(moveNodePreservingWorldPosition).mockReset();

    const doc = await WorkspaceTesting.open({
      workspaceId: `test-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);

    // A REAL graph, not a hand-rolled stub: `moveNode` now runs the placement rules
    // through `canAcceptChildInGraph`, which asks the graph for ancestors and
    // descendants. A stub that answers only `getNode` cannot exercise that check, so
    // the test would be certifying delegation the production path never reaches.
    const page = doc.getPage(doc.getPages()[0]!.id)!;
    graph = page.sceneGraph;
    const frame = createTestNode('frame');
    const rect = createTestNode('rect');
    const section = createTestNode('section');
    graph.addNode(frame, null);
    graph.addNode(rect, null);
    graph.addNode(section, null);
    frameId = frame.id;
    rectId = rect.id;
    sectionId = section.id;

    useSceneStore.setState({ graph } as any);
  });

  it('delegates to engine moveNodePreservingWorldPosition and returns ok', async () => {
    const result = await moveNode({ nodeId: rectId, newParentId: frameId });

    expect(result.ok).toBe(true);
    expect(moveNodePreservingWorldPosition).toHaveBeenCalledWith(
      expect.anything(),
      rectId,
      frameId,
      undefined,
    );
  });

  it('passes index when provided', async () => {
    await moveNode({ nodeId: rectId, newParentId: frameId, index: 2 });

    expect(moveNodePreservingWorldPosition).toHaveBeenCalledWith(
      expect.anything(),
      rectId,
      frameId,
      2,
    );
  });

  it('returns an error for non-existent node', async () => {
    const result = await moveNode({
      nodeId: 'nonexistent',
      newParentId: frameId,
    });

    expect(result.ok).toBe(false);
    expect(moveNodePreservingWorldPosition).not.toHaveBeenCalled();
  });

  it('refuses a placement the parenting rules reject, without writing', async () => {
    // Untrusted plugin code reaches this operation through `WorkspaceActions`, and
    // `SceneGraph.moveNode` writes whatever parent link it is handed — so the refusal
    // has to happen HERE or the document silently becomes illegal.
    const result = await moveNode({ nodeId: sectionId, newParentId: frameId });

    expect(result.ok).toBe(false);
    expect(moveNodePreservingWorldPosition).not.toHaveBeenCalled();
    expect(graph.getNode(sectionId)?.parentId).toBeNull();
  });

  it('delegates to root (null parent)', async () => {
    const result = await moveNode({ nodeId: rectId, newParentId: null });

    expect(result.ok).toBe(true);
    expect(moveNodePreservingWorldPosition).toHaveBeenCalledWith(
      expect.anything(),
      rectId,
      null,
      undefined,
    );
  });
});
