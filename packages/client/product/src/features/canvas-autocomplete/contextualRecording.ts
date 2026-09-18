import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import { observeWorkspaceActions } from '@/features/editor/core/workspace/workspaceActionEvents';
import {
  CONTINUATION_ACTION_LABEL,
  suggestionDismissKeys,
  type CanvasInsertion,
  type CanvasSuggestion,
} from './continuation';
import { createCanvasContextIndex, type ContextChange } from './contextIndex';
import { proposeInsertionCandidates } from './insertionCandidates';
import { proposeSelectionSuggestions } from './selectionCandidates';
import { type CanvasActivity } from './contextualCandidates';
import { STYLE_RECIPES, styleValueKey } from './styleProperties';

/** Session-local evidence. An action authorizes observation; UI settlement authorizes display. */
export function recordContextualCompletions(input: {
  readonly doc: WorkspaceDoc;
  readonly getPage: () => WorkspacePage | null;
  readonly getSelectedIds: () => readonly string[];
  readonly isInteracting: () => boolean;
}) {
  let page: WorkspacePage | null = null;
  let index: ReturnType<typeof createCanvasContextIndex> | null = null;
  let pending: { id: object; changes: Map<string, ContextChange> } | null =
    null;
  let history: CanvasActivity[] = [];
  let candidates: readonly CanvasSuggestion[] = [];
  let continuationAction: object | null = null;
  const protectedProperties = new Set<string>();
  const dismissed = new Set<string>();
  const listeners = new Set<() => void>();
  const publish = (next: readonly CanvasSuggestion[]) => {
    candidates = next;
    for (const listener of listeners) listener();
  };
  const ensurePage = () => {
    const current = input.getPage();
    if (page === current) return;
    index?.dispose();
    page = current;
    index = current ? createCanvasContextIndex(current) : null;
    history = [];
    continuationAction = null;
    protectedProperties.clear();
    dismissed.clear();
    index?.subscribe((changes) => {
      if (!pending) return;
      for (const change of changes) {
        const id = change.after?.id ?? change.before?.id;
        if (!id || (pending.changes.size >= 64 && !pending.changes.has(id)))
          continue;
        const previous = pending.changes.get(id);
        pending.changes.set(id, {
          before: previous ? previous.before : change.before,
          after: change.after,
        });
      }
    });
  };
  const refresh = (invoked = false) => {
    ensurePage();
    const selected = input.getSelectedIds();
    if (
      !page ||
      !index ||
      pending ||
      input.isInteracting() ||
      selected.length === 0
    ) {
      publish([]);
      return;
    }
    // Selecting an old object alone does not resurrect a prior unrelated action.
    if (
      !invoked &&
      !history
        .slice(-2)
        .some((a) =>
          selected.some(
            (id) =>
              a.nodeId === id ||
              page?.sceneGraph.getNode(id)?.parentId === a.nodeId ||
              page?.sceneGraph
                .getAncestors(a.nodeId)
                .some((ancestor) => ancestor.id === id),
          ),
        )
    ) {
      publish([]);
      return;
    }
    publish(
      proposeSelectionSuggestions({
        doc: input.doc,
        page,
        entries: index.entries(),
        selectedIds: selected,
        history,
        protectedProperties,
        dismissed,
        invoked,
      }),
    );
  };
  const stopActions = observeWorkspaceActions(input.doc, (event) => {
    if (event.phase === 'started') {
      ensurePage();
      publish([]);
      pending =
        page && event.label !== CONTINUATION_ACTION_LABEL
          ? { id: event.id, changes: new Map() }
          : null;
      continuationAction =
        event.label === CONTINUATION_ACTION_LABEL ? event.id : null;
      return;
    }
    if (event.id === continuationAction) continuationAction = null;
    const started = pending;
    pending = null;
    if (!started || started.id !== event.id || event.phase !== 'committed')
      return;
    const actions: CanvasActivity[] = [];
    for (const { before, after } of started.changes.values()) {
      if (!after) continue;
      const changes: Record<string, { before: unknown; after: unknown }> = {};
      for (const recipe of STYLE_RECIPES) {
        const oldValue = before?.styles[recipe.key] ?? null;
        const newValue = after.styles[recipe.key] ?? null;
        if (styleValueKey(oldValue) === styleValueKey(newValue)) continue;
        changes[recipe.key] = { before: oldValue, after: newValue };
        if (before) protectedProperties.add(`${after.id}:${recipe.key}`);
      }
      for (const field of [
        'radius',
        'radiusSource',
        'opacity',
        'x',
        'y',
        'width',
        'height',
        'text',
        'parentId',
      ] as const) {
        if (
          before &&
          JSON.stringify(before[field]) === JSON.stringify(after[field])
        )
          continue;
        changes[field] = {
          before: before?.[field] ?? null,
          after: after[field],
        };
        // Creation defaults and authored initial position are not manual property overrides.
        if (before) {
          const property =
            field === 'radius' || field === 'radiusSource'
              ? 'cornerRadius'
              : field;
          if (['cornerRadius', 'width', 'height', 'opacity'].includes(property))
            protectedProperties.add(`${after.id}:${property}`);
        }
      }
      if (Object.keys(changes).length)
        actions.push({
          kind: before ? 'edited' : 'created',
          nodeId: after.id,
          name: after.name,
          changes,
        });
    }
    history = [...history, ...actions].slice(-8);
    refresh();
  });
  const stopRevision = input.doc.subscribeRevision(() => {
    publish([]);
    // Remote changes / undo are not new authored prediction triggers. A captured
    // drag can still settle through its history receipt outside the action runner.
    if (!pending && !continuationAction && !input.isInteracting()) history = [];
  });
  return {
    refresh,
    markAccepted(accepted: readonly CanvasSuggestion[]) {
      for (const candidate of accepted) {
        if (candidate.kind !== 'insert')
          for (const id of candidate.targetIds)
            protectedProperties.add(`${id}:${candidate.property}`);
      }
    },
    nextCandidates(accepted: CanvasSuggestion): readonly CanvasSuggestion[] {
      ensurePage();
      if (page?.id !== accepted.pageId) return [];
      // A Tab acceptance is an explicit choice: never suggest undoing it in the chain.
      if (accepted.kind !== 'insert') {
        for (const id of accepted.targetIds)
          protectedProperties.add(`${id}:${accepted.property}`);
      }
      refresh(true);
      return candidates;
    },
    nextInSeries(accepted: CanvasInsertion): CanvasInsertion | null {
      ensurePage();
      const root = accepted.nodes[0];
      if (
        !page ||
        !index ||
        !root ||
        page.id !== accepted.pageId ||
        !accepted.seriesAxis ||
        input.isInteracting()
      )
        return null;
      return (
        proposeInsertionCandidates({
          doc: input.doc,
          page,
          entries: index.entries(),
          selectedId: root.id,
          history: [],
          protectedProperties,
          dismissed,
          invoked: true,
        }).find((candidate) => candidate.seriesAxis === accepted.seriesAxis) ??
        null
      );
    },
    getCandidates: () => candidates,
    getHistory: () => history as readonly CanvasActivity[],
    dismiss(candidate: CanvasSuggestion) {
      for (const key of suggestionDismissKeys(candidate)) dismissed.add(key);
      if (candidate.kind !== 'insert') {
        for (const id of candidate.targetIds)
          protectedProperties.add(`${id}:${candidate.property}`);
      }
      publish([]);
    },
    reset() {
      pending = null;
      continuationAction = null;
      history = [];
      publish([]);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      stopActions();
      stopRevision();
      index?.dispose();
      listeners.clear();
    },
  };
}
