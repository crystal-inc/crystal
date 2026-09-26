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
});
