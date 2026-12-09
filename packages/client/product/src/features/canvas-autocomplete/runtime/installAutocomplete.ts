import { nodeSceneTargets } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  getCurrentDoc,
  subscribeCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useCanvasPreferencesStore } from '@/features/editor/core/stores/canvasPreferences';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { observeWorkspaceActions } from '@/features/editor/core/workspace/workspaceActionEvents';
import { OPEN_OVERLAY_SELECTOR } from '@/shared/overlays/openOverlay';
import { isKey } from '@/shared/utils/keyboard';
import { isInputOwnedEvent } from '@repo/shared';
import { createDismissals } from '../accept/dismissals';
import {
  AUTOCOMPLETE_ACTION_LABEL,
  createEditHistoryBuffer,
} from '../editHistory/editHistoryBuffer';
import { createPatchPreview } from '../preview/patchPreview';
import { acquireProjection } from '../projection/docProjection';
import { createAutocompleteSession, type AutocompleteSession } from './session';
import {
  getAutocompleteTransport,
  type AutocompleteTransport,
} from './transport';

/** How long a gesture (pointer, text edit, tool switch, foreign preview) must be over before asking. */
const SETTLE_MS = 120;

/** Resolved per call, so a fixture installed after mount (E2E) is honoured. */
const currentTransport: AutocompleteTransport = {
  complete: (input, signal) =>
    getAutocompleteTransport().complete(input, signal),
  report: (input) => getAutocompleteTransport().report(input),
};

/** One mounted editor session owns subscriptions, keyboard priority and request authority. */
export function installCanvasAutocomplete(doc: WorkspaceDoc): {
  session: AutocompleteSession;
  dispose(): void;
} {
  const projectionHandle = acquireProjection(doc);
  const editHistory = createEditHistoryBuffer({
    doc,
    projection: projectionHandle.projection,
  });
  const preview = createPatchPreview(getCurrentLocalScene);
  const dismissals = createDismissals();
  let pointerActive = false;
  let settling = false;
  let settlement: ReturnType<typeof setTimeout> | undefined;

  const enabled = () =>
    useCanvasPreferencesStore.getState().autocomplete === 'on';
  const canEdit = () =>
    getCurrentDoc() === doc &&
    useToolStore.getState().activeTool === 'move' &&
    !useEditingStore.getState().nodeId &&
    !useSelectionStore.getState().editingPathId;
  const canSuggest = () =>
    enabled() &&
    canEdit() &&
    !pointerActive &&
    !settling &&
    preview.isAvailable();
  const focusIds = () => [
    ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
  ];

  const session = createAutocompleteSession({
    doc,
    projection: projectionHandle.projection,
    transport: currentTransport,
    editHistory,
    preview,
    dismissals,
    getPageId: () => useActivePageStore.getState().activePageId,
    getFocusIds: focusIds,
    canSuggest,
    propagationEnabled: () =>
      useCanvasPreferencesStore.getState().autocompletePropagation,
    // Focus follows the accepted nodes, so the follow-up request continues from them.
    onApplied: (createdIds) =>
      useSelectionStore.getState().setSelection(nodeSceneTargets(createdIds)),
  });

  const settle = () => {
    clearTimeout(settlement);
    settling = true;
    settlement = setTimeout(() => {
      settling = false;
      if (canSuggest()) session.schedule({ kind: 'action' });
    }, SETTLE_MS);
  };
  /**
   * Window blur, a page switch, entering or leaving path editing: the suggestion and any request
   * in flight answer a state that is gone. What the user authored and dismissed stays — both are
   * already keyed per page, and forgetting them would let a suggestion overwrite the user's edit.
   */
  const stop = () => {
    clearTimeout(settlement);
    settling = false;
    session.invalidate();
  };
  /** A new document: nothing learned in the old one applies. */
  const reset = () => {
    stop();
    editHistory.reset();
    dismissals.reset();
  };

  const cleanups: (() => void)[] = [
    observeWorkspaceActions(doc, (event) => {
      if (
        event.phase !== 'committed' ||
        event.label === AUTOCOMPLETE_ACTION_LABEL
      )
        return;
      if (pointerActive) return; // the settle after pointerup schedules it
      session.schedule({ kind: 'action' });
    }),
    subscribeCurrentDoc(reset),
    // A change no action announced (a remote edit, an undo that kept the selection) moves the
    // document under the ghost; Tab would refuse it as stale, so it must not stay on screen.
    projectionHandle.projection.subscribe(() => {
      const { status, suggestion } = session.getSnapshot();
      if (
        status === 'ready' &&
        suggestion &&
        suggestion.revision !== projectionHandle.projection.revision
      )
        session.invalidate();
    }),
    useActivePageStore.subscribe((state, previous) => {
      if (state.activePageId !== previous.activePageId) stop();
    }),
    useSelectionStore.subscribe((state, previous) => {
      if (state.editingPathId !== previous.editingPathId) {
        stop();
        return;
      }
      if (state.selection !== previous.selection) {
        session.invalidate();
        if (focusIds().length > 0 && canSuggest())
          session.schedule({ kind: 'selection' });
      }
    }),
    useEditingStore.subscribe((state, previous) => {
      if (state.nodeId === previous.nodeId) return;
      session.invalidate();
      if (!state.nodeId) settle();
    }),
    useToolStore.subscribe((state, previous) => {
      if (
        state.activeTool === previous.activeTool &&
        state.pendingDrop === previous.pendingDrop
      )
        return;
      session.invalidate();
      if (state.activeTool === 'move') settle();
    }),
    useCanvasPreferencesStore.subscribe((state, previous) => {
      if (
        state.autocomplete !== previous.autocomplete &&
        state.autocomplete === 'off'
      )
        session.invalidate();
    }),
  ];

  let stopLocal: (() => void) | undefined;
  const bindLocal = () => {
    stopLocal?.();
    stopLocal = getCurrentLocalScene()?.subscribe((change) => {
      if (change.owner === preview.owner) return;
      // Another owner's preview (a drag, a creation) takes the overlay; ask again once it is gone.
      if (!getCurrentLocalScene()?.isEmpty()) session.invalidate();
      else settle();
    });
    session.invalidate();
  };
  bindLocal();
  cleanups.push(subscribeCurrentLocalScene(bindLocal));

  const pointerDown = () => {
    pointerActive = true;
    session.invalidate();
  };
  const pointerUp = () => {
    if (!pointerActive) return;
    pointerActive = false;
    settle();
  };
  const blur = () => {
    pointerActive = false;
    stop();
  };
  const keyDown = (event: KeyboardEvent) => {
    const active = document.activeElement;
    if (
      isInputOwnedEvent(event) ||
      event.repeat ||
      event.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      active?.closest(
        'button, a, [role="button"], [role="dialog"], [role="menu"]',
      ) ||
      // Nonmodal panels (devtools, plugins) may stay open while the canvas owns focus.
      document.querySelector(OPEN_OVERLAY_SELECTOR)
    )
      return;
    const state = session.getSnapshot();
    if (isKey(event, 'escape')) {
      // Only a VISIBLE suggestion owns Escape. A request in flight is dropped and the key goes on
      // to the canvas (deselect, go to parent) exactly as if autocomplete were not there.
      if (state.status === 'requesting') session.invalidate();
      if (state.status !== 'ready') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      session.dismiss();
      return;
    }
    if (!isKey(event, 'tab')) return;
    if (state.status === 'accepting') {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (state.status !== 'ready') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void (event.shiftKey ? session.acceptAll() : session.accept());
  };
  window.addEventListener('keydown', keyDown, true);
  window.addEventListener('pointerdown', pointerDown, true);
  window.addEventListener('pointerup', pointerUp, true);
  window.addEventListener('pointercancel', pointerUp, true);
  window.addEventListener('blur', blur);

  return {
    session,
    dispose() {
      clearTimeout(settlement);
      session.dispose();
      editHistory.dispose();
      preview.clear();
      for (const stop of cleanups) stop();
      stopLocal?.();
      projectionHandle.release();
      window.removeEventListener('keydown', keyDown, true);
      window.removeEventListener('pointerdown', pointerDown, true);
      window.removeEventListener('pointerup', pointerUp, true);
      window.removeEventListener('pointercancel', pointerUp, true);
      window.removeEventListener('blur', blur);
    },
  };
}
