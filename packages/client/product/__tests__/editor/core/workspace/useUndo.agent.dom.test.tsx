import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import * as Y from 'yjs';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  agentOriginFor,
  releaseAgentOrigins,
} from '@/features/editor/core/workspace/agentOrigins';
import {
  rememberPreApplySelection,
  useUndoSelectionSidecar,
} from '@/features/editor/core/workspace/useUndo';
import { peerRectUpdate } from './_agentUpdates';

afterEach(() => {
  cleanup();
  useSelectionStore.setState(useSelectionStore.getInitialState());
});

describe('undo selection sidecar for agent updates', () => {
  it('restores the selection held before the agent update, not the one after it', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'undo-agent-1' });
    renderHook(() => useUndoSelectionSidecar(doc));
    const update = await peerRectUpdate(doc, 'agent-rect');

    useSelectionStore.getState().setEditingPathId('before-agent');
    rememberPreApplySelection();
    useSelectionStore.getState().setEditingPathId('after-agent');
    Y.applyUpdate(doc.ydoc, update, agentOriginFor(doc, 'run-1', 'Agent'));

    doc.undo.undo();
    expect(useSelectionStore.getState().editingPathId).toBe('before-agent');

    releaseAgentOrigins(doc);
    await doc.destroy();
  });

  it('keeps each turn’s selection from before it, though two turns overlap', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'undo-agent-2' });
    renderHook(() => useUndoSelectionSidecar(doc));
    const first = agentOriginFor(doc, 'run-1', 'Agent');
    const second = agentOriginFor(doc, 'run-2', 'Agent');
    const a = await peerRectUpdate(doc, 'a');
    useSelectionStore.getState().setEditingPathId('before-first');
    rememberPreApplySelection(doc, first);
    useSelectionStore.getState().setEditingPathId('before-second');
    rememberPreApplySelection(doc, second);
    Y.applyUpdate(doc.ydoc, a, first);
    doc.undo.stopCapturing();
    Y.applyUpdate(doc.ydoc, await peerRectUpdate(doc, 'b'), second);
    useSelectionStore.getState().setEditingPathId('after');

    await doc.undo.undoAsync();
    expect(useSelectionStore.getState().editingPathId).toBe('before-second');
    await doc.undo.undoAsync();
    expect(useSelectionStore.getState().editingPathId).toBe('before-first');

    releaseAgentOrigins(doc);
    await doc.destroy();
  });
});
