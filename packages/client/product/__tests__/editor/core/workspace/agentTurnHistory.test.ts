import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  AGENT_TURN_LANDING_GRACE_MS,
  attachAgentTurnLifecycle,
  beginAgentTurnWrite,
  forgetAgentTurn,
  releaseLiveAgentTurn,
  reportAgentTurn,
} from '@/features/editor/core/workspace/agentTurnHistory';
import { forgetPreApplySelection } from '@/features/editor/core/workspace/useUndo';

vi.mock('@/features/editor/core/workspace/useUndo', async (original) => ({
  ...(await original<typeof import('@/features/editor/core/workspace/useUndo')>()),
  forgetPreApplySelection: vi.fn(),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(forgetPreApplySelection).mockClear();
});

function write(doc: WorkspaceDoc, runId: string, id: string) {
  const graph = doc.getPages()[0]!.sceneGraph;
  const turn = beginAgentTurnWrite(doc, runId);
  doc.ydoc.transact(() => graph.addNode({ ...createTestNode('rect'), id }), turn.origin);
  return turn;
}

describe('agent turn history', () => {
  it('lands nothing into a destroyed document, and leaves no timer behind', async () => {
    vi.useFakeTimers();
    const doc = await WorkspaceTesting.open({ workspaceId: 'turn-history-destroy' });
    const history = doc.undo.history;
    attachAgentTurnLifecycle(doc);
    const turn = write(doc, 'run-1', 'agent-node');
    await doc.destroy();
    // The write ends after the document went away (a parted apply aborted by it).
    turn.end();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(AGENT_TURN_LANDING_GRACE_MS * 2);
    expect(history.undoDepth).toBe(0);
  });

  it('drops the selection remembered for a step that joined the turn’s earlier step', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'turn-history-join' });
    const first = write(doc, 'run-1', 'first');
    first.end();
    expect(doc.undo.undoEntries()).toHaveLength(1);
    const tail = write(doc, 'run-1', 'tail');
    tail.end();
    // The tail joined the turn's step: nothing will take its selection.
    expect(doc.undo.undoEntries()).toHaveLength(1);
    expect(forgetPreApplySelection).toHaveBeenCalledWith(doc, tail.origin);
    await doc.destroy();
  });

  it('lands a running turn once its log is gone and a summary says it paused', async () => {
    vi.useFakeTimers();
    const doc = await WorkspaceTesting.open({ workspaceId: 'turn-history-log-lost' });
    const release = attachAgentTurnLifecycle(doc);
    reportAgentTurn(doc, 'run-1', 'running', 'live');
    write(doc, 'run-1', 'agent-node').end();
    // While the log is there, a stale summary does not decide.
    reportAgentTurn(doc, 'run-1', 'paused', 'summary');
    vi.advanceTimersByTime(AGENT_TURN_LANDING_GRACE_MS * 2);
    expect(doc.undo.undoEntries()).toHaveLength(0);
    releaseLiveAgentTurn(doc, 'run-1');
    reportAgentTurn(doc, 'run-1', 'paused', 'summary');
    vi.advanceTimersByTime(AGENT_TURN_LANDING_GRACE_MS * 2);
    expect(doc.undo.undoEntries()).toHaveLength(1);
    release();
    await doc.destroy();
  });

  it('forgets a turn’s writes still in flight when its Undo turn lands', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'turn-history-forget-in-flight' });
    const inFlight = write(doc, 'run-1', 'agent-node');
    forgetAgentTurn(doc, 'run-1');
    inFlight.end();
    expect(doc.undo.undoEntries()).toHaveLength(0);
    expect(doc.undo.redoEntries()).toHaveLength(0);
    await doc.destroy();
  });

  it('forgets every step of the turn, undone ones included, and what lands after', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'turn-history-forget-all' });
    write(doc, 'run-1', 'first').end();
    // The user undoes the turn's step; its tail then lands as a step of its own.
    await doc.undo.undoAsync();
    write(doc, 'run-1', 'tail').end();
    expect(doc.undo.undoEntries()).toHaveLength(1);
    expect(doc.undo.redoEntries()).toHaveLength(1);
    forgetAgentTurn(doc, 'run-1');
    expect(doc.undo.undoEntries()).toHaveLength(0);
    expect(doc.undo.redoEntries()).toHaveLength(0);
    write(doc, 'run-1', 'late').end();
    expect(doc.undo.undoEntries()).toHaveLength(0);
    await doc.destroy();
  });

  it('still forgets a landed turn after many later turns in the document', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'turn-history-forget-old' });
    write(doc, 'run-old', 'first').end();
    expect(doc.undo.undoEntries()).toHaveLength(1);
    // Many later turns that land nothing keep the old turn's step on top of history.
    for (let i = 0; i < 300; i++) beginAgentTurnWrite(doc, `run-${i}`).end();
    expect(doc.undo.undoEntries()).toHaveLength(1);
    forgetAgentTurn(doc, 'run-old');
    expect(doc.undo.undoEntries()).toHaveLength(0);
    await doc.destroy();
  });

  it('holds nothing in a document already being destroyed', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'turn-history-dead' });
    await doc.destroy();
    const turn = beginAgentTurnWrite(doc, 'run-1');
    expect(turn.origin.runId).toBe('run-1');
    expect(() => turn.end()).not.toThrow();
  });
});
