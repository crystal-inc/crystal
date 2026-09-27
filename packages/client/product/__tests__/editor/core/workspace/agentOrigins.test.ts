import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  agentOriginFor,
  isAgentOrigin,
  releaseAgentOrigins,
} from '@/features/editor/core/workspace/agentOrigins';
import { peerRectUpdate } from './_agentUpdates';

describe('agent origins', () => {
  it('is one tracked origin per run, so an applied update lands on the undo stack with its label', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'ao-1' });
    const origin = agentOriginFor(doc, 'run-1', 'Agent: insert Hero');
    expect(agentOriginFor(doc, 'run-1', 'Agent: replace Title')).toBe(origin);
    expect(origin.label).toBe('Agent: replace Title');
    expect(isAgentOrigin(origin)).toBe(true);
    expect(isAgentOrigin({ kind: 'local', label: 'x' })).toBe(false);
    expect(agentOriginFor(doc, 'run-2', 'Agent')).not.toBe(origin);

    const page = doc.getPages()[0]!;
    Y.applyUpdate(doc.ydoc, await peerRectUpdate(doc, 'agent-rect'), origin);
    expect(page.sceneGraph.getNode('agent-rect')).toBeDefined();
    expect(doc.undo.peekUndoLabel()).toBe('Agent: replace Title');

    doc.undo.undo();
    expect(page.sceneGraph.getNode('agent-rect')).toBeUndefined();

    releaseAgentOrigins(doc);
    await doc.destroy();
  });

  it('stops tracking a released run', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'ao-2' });
    const origin = agentOriginFor(doc, 'run-1', 'Agent');
    releaseAgentOrigins(doc);
    Y.applyUpdate(doc.ydoc, await peerRectUpdate(doc, 'late-rect'), origin);
    expect(doc.getPages()[0]!.sceneGraph.getNode('late-rect')).toBeDefined();
    expect(doc.undo.canUndo()).toBe(false);
    // A later run on the same document registers afresh.
    expect(agentOriginFor(doc, 'run-1', 'Agent')).not.toBe(origin);
    releaseAgentOrigins(doc);
    await doc.destroy();
  });
});
