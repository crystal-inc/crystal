import {
  nodeSceneTarget,
  type LocalScene,
  type OwnedLocalScene,
} from '@repo/engine/scene';
import type { CanvasSession } from '../workspace/canvasSession';
import { sceneSelectionNodeIds } from '../selection/sceneSelection';
import { editorStorage, EDITOR_STORAGE_KEYS } from '../storage/editorStorage';
import type { ReadyForDevScope } from './readyForDev';

const owner = Symbol('ready-for-dev-view');
const empty: ReadonlySet<string> = new Set();

export function createReadyForDevProjection(
  session: CanvasSession,
  autoSelect?: {
    documentKey: string;
    canTrack(): boolean;
    isInCode(): boolean;
  },
) {
  let scope: ReadyForDevScope | null = null;
  let attached = false;
  let local: LocalScene | null = null;
  let layer: OwnedLocalScene | null = null;
  let offScene: (() => void) | undefined;
  let engine: ReturnType<CanvasSession['getEngine']> = null;
  let restoreComponentSetOutlines: (() => void) | undefined;
  let hidden = empty;
  let sections = empty;
  let labels: NonNullable<
    ReturnType<typeof session.getEngine>
  >['containerLabels'];
  let releaseSelection: (() => void) | undefined;
  let selectedGraph: ReadyForDevScope['graph'] = null;
  let selectedPage: string | null = null;
  let pageId: string | null = null;
  let automaticIds: readonly string[] = [];
  let reconciling = false;
  const considered = new Set<string>();
  let deselected = new Set<string>();
  let deselectionKey: string | null = null;
  const selectionPort = session.binding.state.selection;
  let lastSettled = selectionPort.getState().selection;

  const recordDeselections = () => {
    const selection = selectionPort.getState().selection;
    const previous = lastSettled;
    lastSettled = selection;
    if (
      reconciling ||
      !autoSelect?.canTrack() ||
      !session.binding.isCurrent() ||
      !deselectionKey ||
      !scope?.graph ||
      scope.graph !== selectedGraph ||
      session.binding.state.scene.getState().graph !== selectedGraph ||
      session.binding.state.page.getState().activePageId !== selectedPage
    )
      return;
    let changed = false;
    const next = sceneSelectionNodeIds(selection);
    for (const id of sceneSelectionNodeIds(previous)) {
      if (
        !next.has(id) &&
        scope.selectableIds.has(id) &&
        !deselected.has(id) &&
        !scope.graph.getAncestors(id).some((parent) => next.has(parent.id))
      ) {
        deselected.add(id);
        changed = true;
      }
    }
    for (const id of next) {
      if (deselected.delete(id)) changed = true;
    }
    if (changed) editorStorage.set(deselectionKey, [...deselected]);
  };

  const applyDefaultSelection = (active: ReadyForDevScope) => {
    if (
      !autoSelect ||
      !autoSelect.isInCode() ||
      !active.graph ||
      !pageId ||
      !session.binding.isCurrent()
    )
      return;
    if (active.graph !== selectedGraph || pageId !== selectedPage) {
      selectedGraph = active.graph;
      selectedPage = pageId;
      considered.clear();
      deselectionKey = `${EDITOR_STORAGE_KEYS.codeCanvasDeselections}:${encodeURIComponent(autoSelect.documentKey)}:${encodeURIComponent(pageId)}`;
      const saved = editorStorage.get<unknown>(deselectionKey, []);
      deselected = new Set(
        Array.isArray(saved)
          ? saved.filter((id): id is string => typeof id === 'string')
          : [],
      );
      selectionPort.getState().clearSelection();
    }

    const added = automaticIds.filter((id) => {
      if (considered.has(id)) return false;
      considered.add(id);
      return !deselected.has(id);
    });
    if (!added.length) return;
    const current = selectionPort.getState();
    const targets = [...current.selection.targets.values()];
    const covered = new Set<string>();
    for (const target of targets) {
      const id = target.kind === 'node' ? target.nodeId : target.instanceId;
      covered.add(id);
      for (const parent of active.graph.getAncestors(id))
        covered.add(parent.id);
    }
    const defaults = added.filter((id) => !covered.has(id));
    if (defaults.length)
      current.setSelection([...targets, ...defaults.map(nodeSceneTarget)]);
  };

  const resetLayer = () => {
    layer?.clear();
    layer = null;
    hidden = empty;
    sections = empty;
  };

  const apply = () => {
    const nextLabels = session.getEngine()?.containerLabels;
    if (labels !== nextLabels) labels?.setExcludedLabels?.(empty);
    labels = nextLabels;
    if (!scope?.graph || !local?.isBasedOn(scope.graph)) {
      resetLayer();
      labels?.setExcludedLabels?.(empty);
      return;
    }

    const { hiddenBranches, supportingSections } = scope;
    const current = layer ?? local.forOwner(owner);
    layer = current;
    current.batch(() => {
      for (const id of hidden) {
        if (!hiddenBranches.has(id) && !supportingSections.has(id))
          current.releaseOverride(id);
      }
      for (const id of sections) {
        if (!supportingSections.has(id) && !hiddenBranches.has(id))
          current.releaseOverride(id);
      }
      // Keep hidden component definitions available to their visible instances.
      for (const id of hiddenBranches) {
        if (!hidden.has(id))
          current.replaceOverride(id, { appearance: { visible: false } });
      }
      for (const id of supportingSections) {
        if (sections.has(id)) continue;
        current.replaceOverride(id, {
          fills: { fills: [] },
          strokes: { strokes: [] },
          effects: { effects: [] },
        });
      }
    });
    hidden = hiddenBranches;
    sections = supportingSections;
    labels?.setExcludedLabels?.(sections);
  };

  const bind = () => {
    const nextEngine = session.getEngine();
    if (nextEngine !== engine) {
      restoreComponentSetOutlines?.();
      engine = nextEngine;
      restoreComponentSetOutlines = engine?.hideComponentSetOutlines?.();
    }
    const next = session.getLocalScene();
    if (next !== local) {
      offScene?.();
      resetLayer();
      local = next;
      offScene = local?.subscribe((change) => {
        if (change.kind !== 'rebind') return;
        resetLayer();
        apply();
      });
    }
    apply();
  };

  const updateSelection = (scopeChanged: boolean) => {
    reconciling = true;
    try {
      if (scopeChanged) {
        releaseSelection?.();
        const active = scope;
        releaseSelection = active
          ? selectionPort
              .getState()
              .restrictTargets(
                (target) =>
                  autoSelect?.isInCode() === false ||
                  active.includes(
                    target.kind === 'node' ? target.nodeId : target.instanceId,
                  ),
              )
          : undefined;
      }
      if (scope) applyDefaultSelection(scope);
    } finally {
      lastSettled = selectionPort.getState().selection;
      reconciling = false;
    }
  };

  return {
    set(
      next: ReadyForDevScope,
      nextPage: string | null,
      nextAutomaticIds: readonly string[],
    ) {
      const scopeChanged = next !== scope;
      scope = next;
      pageId = nextPage;
      automaticIds = nextAutomaticIds;
      if (!attached) return;
      updateSelection(scopeChanged);
      if (scopeChanged) apply();
    },
    attach() {
      attached = true;
      const restoreMultiSelectionBox = session.binding.state.selection
        .getState()
        .hideMultiSelectionBox();
      const offRenderer = session.subscribeRenderer(bind);
      const offSelection = autoSelect
        ? selectionPort.subscribe((next, previous) => {
            if (next.selectionCommitVersion !== previous.selectionCommitVersion)
              recordDeselections();
          })
        : undefined;
      updateSelection(true);
      bind();
      return () => {
        attached = false;
        offRenderer();
        offSelection?.();
        offScene?.();
        offScene = undefined;
        releaseSelection?.();
        releaseSelection = undefined;
        restoreMultiSelectionBox();
        restoreComponentSetOutlines?.();
        restoreComponentSetOutlines = undefined;
        engine = null;
        labels?.setExcludedLabels?.(empty);
        labels = undefined;
        resetLayer();
        local = null;
      };
    },
  };
}
