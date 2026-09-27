import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import {
  agentOriginFor,
  releaseAgentOrigins,
} from '@/features/editor/core/workspace/agentOrigins';
import {
  countRunUndoEntries,
  undoRun,
} from '@/features/design-agent/runtime/undoRun';

function rect(id: string) {
  return {
    ...createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    }),
    id,
  };
}

/** Applies one agent step the way the realtime client does: its own capture window. */
function agentStep(doc: WorkspaceDoc, runId: string, write: () => void) {
  const origin = agentOriginFor(doc, runId, `Agent: ${runId}`);
  doc.undo.stopCapturing();
  doc.ydoc.transact(write, origin);
  doc.undo.stopCapturing();
}

describe('undoRun', () => {
  it('undoes consecutive top entries of the run and stops at a foreign entry', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'ur-1' });
    const page = doc.getPages()[0]!;
    agentStep(doc, 'run-1', () => page.sceneGraph.addNode(rect('a'), null));
    await doc.atomic('User move', () => {
      page.sceneGraph.updateComponent('a', 'transform', { x: 5 });
    });
    agentStep(doc, 'run-1', () => page.sceneGraph.addNode(rect('b'), null));

    await expect(undoRun(doc, 'run-1')).resolves.toEqual({
      undone: 1,
      remaining: 1,
    });
    expect(page.sceneGraph.getNode('b')).toBeUndefined();
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(5);
    releaseAgentOrigins(doc);
    await doc.destroy();
  });

  it("leaves another run's entries alone and counts only its own", async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'ur-2' });
    const page = doc.getPages()[0]!;
    agentStep(doc, 'run-1', () => page.sceneGraph.addNode(rect('a'), null));
    agentStep(doc, 'run-1', () => page.sceneGraph.addNode(rect('b'), null));
    agentStep(doc, 'run-2', () => page.sceneGraph.addNode(rect('c'), null));

    expect(countRunUndoEntries(doc, 'run-1')).toBe(2);
    await expect(undoRun(doc, 'run-1')).resolves.toEqual({
      undone: 0,
      remaining: 2,
    });
    await expect(undoRun(doc, 'run-2')).resolves.toEqual({
      undone: 1,
      remaining: 0,
    });
    await expect(undoRun(doc, 'run-1')).resolves.toEqual({
      undone: 2,
      remaining: 0,
    });
    expect(page.sceneGraph.getNode('a')).toBeUndefined();
    releaseAgentOrigins(doc);
    await doc.destroy();
  });
});
