import type { WorkspaceDoc } from '@repo/workspace';
import { apiClient } from '@/shared/api/client';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import {
  getCurrentDoc,
  subscribeCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import { isKey, isTypingInInput } from '@/shared/utils/keyboard';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';
import {
  applyCanvasContinuation,
  applyCanvasContinuations,
} from './applyContinuation';
import {
  compatibleSuggestions,
  suggestionOperationKey,
} from './suggestionQueue';
import { recordCanvasContinuations } from './recording';
import { proposeSelectionSuggestions } from './selectionCandidates';
import { recordContextualCompletions } from './contextualRecording';
import { suggestionDismissKeys, type CanvasSuggestion } from './continuation';
import { buildCanvasActionSpace, type CanvasComposition } from './actionSpace';
import { createInsertionPreview } from './insertionPreview';
import {
  createCanvasAutocompleteController,
  type CanvasAutocompleteMode,
} from './controller';

/** One mounted editor session owns subscriptions, keyboard priority and request authority. */
export function installCanvasAutocomplete(doc: WorkspaceDoc) {
  let pointerActive = false;
  let settling = false;
  let settlement: ReturnType<typeof setTimeout> | undefined;
  const dismissed = new Set<string>();
  let composition: CanvasComposition | null = null;
  let compositionSelection: readonly string[] | null = null;
  const preview = createInsertionPreview(getCurrentLocalScene);
  const canEdit = () =>
    getCurrentDoc() === doc &&
    useToolStore.getState().activeTool === 'move' &&
    !useEditingStore.getState().nodeId &&
    !useSelectionStore.getState().editingPathId;
  const canSuggest = () =>
    canEdit() && !pointerActive && !settling && preview.isAvailable();
  const getPage = () =>
    doc.getPage(useActivePageStore.getState().activePageId ?? '') ?? null;
  const controller = createCanvasAutocompleteController({
    workspaceId: doc.id,
    prepareQueue: (candidates) =>
      compatibleSuggestions(
        availableCandidates(candidates),
        (id) =>
          getPage()
            ?.sceneGraph.getAncestors(id)
            .map((node) => node.id) ?? [],
      ),
    select: (request, signal) =>
      apiClient.canvasAutocomplete.select(request, { signal }),
    nextInSeries: (accepted) => contextual.nextInSeries(accepted),
    rebaseQueue: (remaining, accepted) => {
      contextual.markAccepted(accepted);
      if (!remaining.length) return [];
      if (controller.getSnapshot().mode === 'jev' && composition)
        return availableCandidates(composition.rebase(remaining));
      const fresh = availableCandidates(
        contextual.nextCandidates(accepted[accepted.length - 1]!),
      );
      return remaining.flatMap((previous) => {
        const current = fresh.find(
          (candidate) =>
            suggestionOperationKey(candidate) ===
            suggestionOperationKey(previous),
        );
        return current ? [{ ...current, id: previous.id }] : [];
      });
    },
    nextComposition: (accepted) => {
      contextual.nextCandidates(accepted);
      const input = contextual.getContext();
      if (accepted.kind === 'insert') {
        const root = accepted.nodes[0];
        // Continue from the new sibling; completing a container keeps its scope.
        if (root && !accepted.targetIds.includes(root.parentId ?? ''))
          compositionSelection = [root.id];
      }
      composition =
        input && canSuggest()
          ? buildCanvasActionSpace({
              ...input,
              selectedIds: compositionSelection ?? input.selectedIds,
            })
          : null;
      return composition;
    },
    nextCandidates: (accepted) =>
      availableCandidates(contextual.nextCandidates(accepted)),
    apply: (candidate, isCurrent) =>
      applyCanvasContinuation({
        doc,
        candidate,
        isCurrent: () =>
          isCurrent() && canSuggest() && getPage()?.id === candidate.pageId,
      }),
    applyAll: (candidates, isCurrent) =>
      applyCanvasContinuations({
        doc,
        candidates,
        isCurrent: () =>
          isCurrent() &&
          canSuggest() &&
          candidates.every((candidate) => getPage()?.id === candidate.pageId),
      }),
  });
  const recorder = recordCanvasContinuations({
    doc,
    getPage: () =>
      controller.getSnapshot().mode !== 'off' && canEdit() ? getPage() : null,
    getSelectedIds: () => [
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ],
  });
  const contextual = recordContextualCompletions({
    doc,
    getPage: () => (controller.getSnapshot().mode !== 'off' ? getPage() : null),
    getSelectedIds: () => [
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ],
    isInteracting: () => pointerActive || settling || !canSuggest(),
    broadActivityContext: () => controller.getSnapshot().mode === 'jev',
    propose: (input) =>
      controller.getSnapshot().mode === 'jev'
        ? []
        : proposeSelectionSuggestions(input),
  });
  const availableCandidates = (candidates: readonly CanvasSuggestion[]) =>
    canSuggest()
      ? candidates.filter(
          (candidate) =>
            ((candidate.kind !== 'insert' && candidate.kind !== 'style') ||
              getCurrentLocalScene() !== null) &&
            !suggestionDismissKeys(candidate).some((key) => dismissed.has(key)),
        )
      : [];
  const offer = () => {
    if (controller.getSnapshot().status === 'accepting') return;
    if (controller.getSnapshot().mode === 'jev') {
      const input = contextual.getContext();
      compositionSelection = input?.selectedIds ?? null;
      composition =
        input && canSuggest() ? buildCanvasActionSpace(input) : null;
      controller.offerComposition(composition);
      return;
    }
    const context = contextual.getCandidates();
    const repeated = recorder.getCandidate();
    const candidates = context.length ? context : repeated ? [repeated] : [];
    controller.offer(availableCandidates(candidates));
  };
  const settle = () => {
    clearTimeout(settlement);
    settling = true;
    settlement = setTimeout(() => {
      settling = false;
      if (canSuggest()) {
        contextual.refresh();
      }
    }, 120);
  };
  const reset = () => {
    clearTimeout(settlement);
    settling = false;
    controller.invalidate();
    composition = null;
    compositionSelection = null;
    recorder.reset();
    contextual.reset();
    dismissed.clear();
  };
  const cleanups = [
    controller.subscribe(() =>
      preview.sync(controller.getSnapshot().suggestions),
    ),
    recorder.subscribe(() => {
      if (controller.getSnapshot().mode !== 'jev') offer();
    }),
    contextual.subscribe(offer),
    subscribeCurrentDoc(reset),
    useActivePageStore.subscribe((state, previous) => {
      if (state.activePageId !== previous.activePageId) reset();
    }),
    useSelectionStore.subscribe((state, previous) => {
      if (state.selection !== previous.selection) controller.invalidate();
      if (state.editingPathId !== previous.editingPathId) reset();
    }),
    useEditingStore.subscribe((state, previous) => {
      if (state.nodeId !== previous.nodeId) {
        controller.invalidate();
        if (!state.nodeId) settle();
      }
    }),
    useToolStore.subscribe((state, previous) => {
      if (
        state.activeTool !== previous.activeTool ||
        state.pendingDrop !== previous.pendingDrop
      ) {
        controller.invalidate();
        if (state.activeTool === 'move') settle();
      }
    }),
  ];
  let stopLocal: (() => void) | undefined;
  const bindLocal = () => {
    stopLocal?.();
    preview.clear();
    stopLocal = getCurrentLocalScene()?.subscribe((change) => {
      if (change.owner === preview.owner) return;
      if (!getCurrentLocalScene()?.isEmpty()) controller.invalidate();
      else settle();
    });
    controller.invalidate();
  };
  bindLocal();
  cleanups.push(subscribeCurrentLocalScene(bindLocal));
  const withinControls = (target: EventTarget | null) =>
    target instanceof Element &&
    Boolean(target.closest('[data-canvas-autocomplete-controls]'));
  const pointerDown = (event: PointerEvent) => {
    if (withinControls(event.target)) return;
    pointerActive = true;
    controller.invalidate();
  };
  const pointerUp = (event: PointerEvent) => {
    if (withinControls(event.target)) return;
    pointerActive = false;
    settle();
  };
  const blur = () => {
    pointerActive = false;
    reset();
  };
  const dismiss = () => {
    const candidates = controller.getSnapshot().suggestions;
    for (const candidate of candidates) {
      for (const key of suggestionDismissKeys(candidate)) dismissed.add(key);
      contextual.dismiss(candidate);
    }
    controller.dismiss();
  };
  const keyDown = (event: KeyboardEvent) => {
    const active = document.activeElement;
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      !canSuggest() ||
      isTypingInInput(active) ||
      isTypingInInput(event.target) ||
      active?.closest(
        'button, a, [role="button"], [role="dialog"], [role="menu"]',
      ) ||
      document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')
    )
      return;
    const state = controller.getSnapshot();
    if (event.shiftKey && !isKey(event, 'tab')) return;
    if (
      isKey(event, 'escape') &&
      (state.status === 'selecting' || state.status === 'debouncing')
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      dismiss();
      return;
    }
    // Don't navigate away while an accepted change commits or its next suggestion loads.
    if (
      (state.status === 'accepting' ||
        (state.continuing && state.status === 'selecting')) &&
      isKey(event, 'tab')
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (!controller.getSnapshot().suggestion) return;
    if (isKey(event, 'tab')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      void (event.shiftKey ? controller.acceptAll() : controller.accept());
    } else if (isKey(event, 'escape')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      dismiss();
    }
  };
  window.addEventListener('keydown', keyDown, true);
  window.addEventListener('pointerdown', pointerDown, true);
  window.addEventListener('pointerup', pointerUp, true);
  window.addEventListener('pointercancel', pointerUp, true);
  window.addEventListener('blur', blur);
  const setMode = (mode: CanvasAutocompleteMode) => {
    reset();
    controller.setMode(mode);
    contextual.refresh();
    editorStorage.set(EDITOR_STORAGE_KEYS.canvasAutocomplete, mode);
  };
  const saved = editorStorage.get<unknown>(
    EDITOR_STORAGE_KEYS.canvasAutocomplete,
    'off',
  );
  controller.setMode(saved === 'local' || saved === 'jev' ? saved : 'off');
  return {
    ...controller,
    setMode,
    dismiss,
    suggest() {
      if (canSuggest()) contextual.refresh(true);
    },
    dispose() {
      clearTimeout(settlement);
      controller.dispose();
      preview.clear();
      recorder.dispose();
      contextual.dispose();
      cleanups.forEach((stop) => stop());
      stopLocal?.();
      window.removeEventListener('keydown', keyDown, true);
      window.removeEventListener('pointerdown', pointerDown, true);
      window.removeEventListener('pointerup', pointerUp, true);
      window.removeEventListener('pointercancel', pointerUp, true);
      window.removeEventListener('blur', blur);
    },
  };
}
