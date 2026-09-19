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
import { CONTINUATION_PROPERTIES } from './properties';
import {
  createCanvasActivityMemory,
  type CanvasElementActivity,
} from './activityMemory';

const OBSERVED_FIELDS = [
  'name',
  'type',
  'parentId',
  'x',
  'y',
  'width',
  'height',
  'rotation',
  'radius',
  'radiusSource',
  'opacity',
  'smoothing',
  'text',
  'visible',
  'childCount',
] as const;
const scalarProperty = (field: (typeof OBSERVED_FIELDS)[number]) =>
  field === 'radius'
    ? 'cornerRadius'
    : field === 'smoothing'
      ? 'cornerSmoothing'
      : field;
const manuallyProtectedProperties = new Set<string>(
  // Position nudges remain usable evidence for later alignment suggestions.
  CONTINUATION_PROPERTIES.filter(
    (property) => property !== 'x' && property !== 'y',
  ),
);

/** Session-local evidence. An action authorizes observation; UI settlement authorizes display. */
export function recordContextualCompletions(input: {
  readonly doc: WorkspaceDoc;
  readonly getPage: () => WorkspacePage | null;
  readonly getSelectedIds: () => readonly string[];
  readonly isInteracting: () => boolean;
  readonly propose?: typeof proposeSelectionSuggestions;
  readonly broadActivityContext?: () => boolean;
}) {
  let page: WorkspacePage | null = null;
  let index: ReturnType<typeof createCanvasContextIndex> | null = null;
  let pending: {
    id: object;
    label: string;
    selectedIds: readonly string[];
    changes: Map<string, ContextChange>;
    historyIdentity?: object;
  } | null = null;
  const pageMemories = new Map<
    WorkspacePage,
    {
      memory: ReturnType<typeof createCanvasActivityMemory>;
      protectedProperties: Set<string>;
      dismissed: Set<string>;
    }
  >();
  let memory: ReturnType<typeof createCanvasActivityMemory> | null = null;
  let continuationHistory: object | undefined;
  let acceptedHistory: object | undefined;
  let history: CanvasActivity[] = [];
  let candidates: readonly CanvasSuggestion[] = [];
  let context: Parameters<typeof proposeSelectionSuggestions>[0] | null = null;
  let continuationAction: object | null = null;
  let protectedProperties = new Set<string>();
  let dismissed = new Set<string>();
  let historyCounterpart: object | undefined;
  const listeners = new Set<() => void>();
  const publish = (
    next: readonly CanvasSuggestion[],
    current: typeof context = null,
  ) => {
    candidates = next;
    context = current;
    for (const listener of listeners) listener();
  };
  const ensurePage = () => {
    const current = input.getPage();
    if (page === current) return;
    index?.dispose();
    pending = null;
    page = current;
    const state = current
      ? (pageMemories.get(current) ?? {
          memory: createCanvasActivityMemory(current.id),
          protectedProperties: new Set<string>(),
          dismissed: new Set<string>(),
        })
      : null;
    memory = state?.memory ?? null;
    protectedProperties = state?.protectedProperties ?? new Set();
    dismissed = state?.dismissed ?? new Set();
    if (current && state) {
      pageMemories.delete(current);
      pageMemories.set(current, state);
      if (pageMemories.size > 4)
        pageMemories.delete(pageMemories.keys().next().value!);
    }
    continuationHistory = undefined;
    acceptedHistory = undefined;
    index = current ? createCanvasContextIndex(current) : null;
    history = [];
    continuationAction = null;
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
    // Local repetition requires a related edit; the semantic catalogue lets Jev
    // interpret the activity, including an edit elsewhere in the selection context.
    if (
      !invoked &&
      (input.broadActivityContext?.()
        ? !history.length
        : !history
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
            ))
    ) {
      publish([]);
      return;
    }
    const current = {
      doc: input.doc,
      page,
      entries: index.entries(),
      selectedIds: selected,
      history,
      workflow: memory?.snapshot(),
      protectedProperties,
      dismissed,
      invoked,
    };
    publish((input.propose ?? proposeSelectionSuggestions)(current), current);
  };
  const stopActions = observeWorkspaceActions(input.doc, (event) => {
    if (event.phase === 'started') {
      ensurePage();
      publish([]);
      pending =
        page && event.label !== CONTINUATION_ACTION_LABEL
          ? {
              id: event.id,
              label: event.label,
              selectedIds: [...input.getSelectedIds()],
              changes: new Map(),
            }
          : null;
      continuationHistory = undefined;
      acceptedHistory = undefined;
      continuationAction =
        event.label === CONTINUATION_ACTION_LABEL ? event.id : null;
      return;
    }
    if (event.id === continuationAction) {
      acceptedHistory =
        event.phase === 'committed' ? continuationHistory : undefined;
      continuationHistory = undefined;
      continuationAction = null;
    }
    const started = pending;
    pending = null;
    if (!started || started.id !== event.id || event.phase !== 'committed')
      return;
    memory?.recordAction(
      started.label,
      started.selectedIds,
      workflowChanges([...started.changes.values()]),
      started.historyIdentity,
    );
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
      for (const field of OBSERVED_FIELDS) {
        if (
          before &&
          JSON.stringify(before[field]) === JSON.stringify(after[field])
        )
          continue;
        changes[field === 'smoothing' ? 'cornerSmoothing' : field] = {
          before: before?.[field] ?? null,
          after: after[field],
        };
        // Creation defaults and authored initial position are not manual property overrides.
        if (before) {
          const property =
            field === 'radius' || field === 'radiusSource'
              ? 'cornerRadius'
              : scalarProperty(field);
          if (manuallyProtectedProperties.has(property))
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
  const stopHistoryAdded = input.doc.undo.on('stack-item-added', (event) => {
    const action = input.doc.undo.activeHistoryAction;
    if (action) {
      // Yjs adds the inverse item before popping the original item.
      if (action === 'undo' || action === 'redo')
        historyCounterpart = event.stackItem;
      return;
    }
    historyCounterpart = undefined;
    if (pending) pending.historyIdentity = event.stackItem;
    if (continuationAction) continuationHistory = event.stackItem;
  });
  const stopHistoryPopped = input.doc.undo.on('stack-item-popped', (event) => {
    const counterpart = historyCounterpart;
    historyCounterpart = undefined;
    if (input.doc.undo.activeHistoryAction !== event.type) return;
    for (const remembered of pageMemories.values()) {
      if (event.type === 'undo')
        remembered.memory.recordUndo(event.stackItem, counterpart);
      else remembered.memory.recordRedo(event.stackItem, counterpart);
    }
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
      ensurePage();
      const matching = accepted.filter(
        (candidate) => candidate.pageId === page?.id,
      );
      memory?.recordFeedback(
        'accepted',
        matching,
        acceptedHistory,
        matching.flatMap((candidate) => {
          if (candidate.kind === 'insert') return [];
          return candidate.targetIds.flatMap((id) => {
            const entry = index?.entries().get(id);
            if (!entry) return [];
            const snapshot = workflowChanges([{ after: entry }])[0];
            const value = snapshot?.changes[candidate.property];
            return value
              ? [
                  {
                    kind: 'edited' as const,
                    nodeId: id,
                    name: entry.name,
                    changes: { [candidate.property]: value },
                  },
                ]
              : [];
          });
        }),
      );
      acceptedHistory = undefined;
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
    getContext: () =>
      context ? { ...context, workflow: memory?.snapshot() } : null,
    getHistory: () => history as readonly CanvasActivity[],
    dismiss(candidate: CanvasSuggestion) {
      ensurePage();
      if (candidate.pageId === page?.id)
        memory?.recordFeedback('dismissed', [candidate]);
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
      stopHistoryAdded();
      stopHistoryPopped();
      pageMemories.clear();
      index?.dispose();
      listeners.clear();
    },
  };
}

/** Capture authored evidence independently of the Local predictor's short history. */
function workflowChanges(
  changes: readonly ContextChange[],
): CanvasElementActivity[] {
  return changes.flatMap(({ before, after }) => {
    const node = after ?? before;
    if (!node) return [];
    const properties: Record<string, { before: unknown; after: unknown }> = {};
    for (const field of OBSERVED_FIELDS) {
      const previous = before?.[field] ?? null;
      const next = after?.[field] ?? null;
      if (before && after && JSON.stringify(previous) === JSON.stringify(next))
        continue;
      const property = scalarProperty(field);
      properties[property] = { before: previous, after: next };
    }
    for (const recipe of STYLE_RECIPES) {
      const previous = styleValueKey(before?.styles[recipe.key]);
      const next = styleValueKey(after?.styles[recipe.key]);
      if (before && after && previous === next) continue;
      properties[recipe.key] = {
        before: JSON.parse(previous),
        after: JSON.parse(next),
      };
    }
    return Object.keys(properties).length
      ? [
          {
            kind: !after ? 'removed' : before ? 'edited' : 'created',
            nodeId: node.id,
            name: node.name,
            changes: properties,
          },
        ]
      : [];
  });
}
