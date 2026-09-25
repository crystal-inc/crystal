import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import { observeWorkspaceActions } from '@/features/editor/core/workspace/workspaceActionEvents';
import {
  CONTINUATION_ACTION_LABEL,
  captureContinuationNeighborhood,
  detectContinuationEdit,
  proposeCanvasContinuation,
  type CanvasContinuation,
  type ContinuationEdit,
  type ContinuationNode,
} from './continuation';

export function recordCanvasContinuations(dependencies: {
  readonly doc: WorkspaceDoc;
  readonly getPage: () => WorkspacePage | null;
  readonly getSelectedIds: () => readonly string[];
}) {
  const { doc } = dependencies;
  let candidate: CanvasContinuation | null = null;
  let history: ContinuationEdit[] = [];
  let pending: {
    id: object;
    page: WorkspacePage;
    selectedId: string;
    nodes: readonly ContinuationNode[];
  } | null = null;
  const listeners = new Set<() => void>();
  const publish = (value: CanvasContinuation | null) => {
    candidate = value;
    for (const listener of listeners) listener();
  };
  const reset = () => {
    history = [];
    pending = null;
    publish(null);
  };
  const stopRevision = doc.subscribeRevision(() => {
    if (pending === null) history = [];
    publish(null);
  });
  const stopActions = observeWorkspaceActions(doc, (event) => {
    if (event.label === CONTINUATION_ACTION_LABEL) {
      reset();
      return;
    }
    if (event.phase === 'started') {
      publish(null);
      const page = dependencies.getPage();
      const selected = dependencies.getSelectedIds();
      if (!page || selected.length !== 1) {
        reset();
        return;
      }
      pending = {
        id: event.id,
        page,
        selectedId: selected[0]!,
        nodes: captureContinuationNeighborhood(page.sceneGraph, selected),
      };
      return;
    }
    const started = pending;
    pending = null;
    if (
      !started ||
      started.id !== event.id ||
      event.phase !== 'committed' ||
      dependencies.getPage() !== started.page
    ) {
      reset();
      return;
    }
    const nodes = captureContinuationNeighborhood(started.page.sceneGraph, [
      started.selectedId,
    ]);
    const edit = detectContinuationEdit(
      started.nodes,
      nodes,
      started.selectedId,
    );
    if (!edit) {
      reset();
      return;
    }
    history = [...history.slice(-7), edit];
    publish(
      proposeCanvasContinuation({
        pageId: started.page.id,
        revision: doc.getRevision(),
        history,
        nodes,
      }),
    );
  });
  return {
    getCandidate: () => candidate,
    reset,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      stopActions();
      stopRevision();
      listeners.clear();
      history = [];
      pending = null;
      candidate = null;
    },
  };
}
