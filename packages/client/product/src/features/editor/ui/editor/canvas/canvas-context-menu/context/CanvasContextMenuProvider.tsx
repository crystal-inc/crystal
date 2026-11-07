import { reorderLayersFromSelection } from '@/features/editor/core/operations/interactive/reorderLayersFromSelection';
import { isSceneSelectionEditable } from '@/features/editor/core/selection/selectionEditDecision';
import type { ReactNode } from 'react';
import { useOpenBrowserPreviewSpace } from '@/features/editor/ui/editor/components/useOpenBrowserPreviewSpace';
import { canConvertNodeType } from '@repo/engine/operations';
import { getParentingConfig, hasComponent } from '@repo/engine/nodes';
import {
  useCanvasSceneStore,
  useCanvasSelectionStore,
} from '@/features/editor/core/hooks/useCanvasState';
import { canvasSceneContext } from '@/features/editor/core/operations/interactive/canvasSelectionOperation';
import { wrapInContainerFromSelection } from '@/features/editor/core/operations/interactive/wrapInContainerFromSelection';
import { unwrapContainerFromSelection } from '@/features/editor/core/operations/interactive/unwrapContainerFromSelection';
import { convertNodeTypeFromSelection } from '@/features/editor/core/operations/interactive/convertNodeTypeFromSelection';
import { openSelectionInFocus } from '@/features/editor/core/operations/interactive/openSelectionInFocus';
import { canOpenInBrowser as canOpenNodesInBrowser } from '@/features/editor/core/operations/canOpenInBrowser';
import {
  focusAnchorIds,
  resolveFocusFrame,
} from '@/features/focus-mode/core/resolveFocusFrame';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { exportSelectionFromContext } from '@/features/editor/core/operations/interactive/exportSelectionFromContext';
import {
  addAutoLayoutFromSelection,
  removeAutoLayoutFromSelection,
} from '@/features/editor/core/operations/interactive/autoLayoutFromSelection';
import { autoLayoutSelectionAction } from '@/features/editor/core/operations/autoLayoutSelectionAction';
import {
  eligibleSceneSelectionNodeIds,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';
import { findNodesWithSame } from '@/features/editor/core/utils/findNodesWithSame';
import { nodeSceneTargets } from '@repo/engine/scene';
import {
  CanvasContextMenuContext,
  type CanvasContextMenuActions,
  type CanvasContextMenuValue,
} from './CanvasContextMenuContext';

/**
 * Computes selection-derived state, action handlers, and per-action
 * eligibility (meta) for the canvas context menu. Consumers compose only
 * the action subcomponents they need; the gate booleans live in meta so
 * each item can render conditionally without re-deriving logic.
 */
export function CanvasContextMenuProvider({
  children,
}: {
  children: ReactNode;
}) {
  const canvas = useOptionalCanvasSession();
  const openBrowser = useOpenBrowserPreviewSpace();
  const selection = useCanvasSelectionStore((s) => s.selection);
  const setSelection = useCanvasSelectionStore((s) => s.setSelection);
  const graph = useCanvasSceneStore((s) => s.graph);

  const ids = [...sceneSelectionNodeIds(selection)];
  const nodes = graph
    ? ids.map((id) => graph.getNode(id)).filter((n) => n != null)
    : [];
  const hasSelection = nodes.length > 0;
  const context = canvas ? canvasSceneContext(canvas, graph) : undefined;
  const canEditSelection =
    context !== null && isSceneSelectionEditable(selection, context);

  // `wrapInContainer` supports cross-parent selections — it wraps at the
  // selection's deepest common ancestor (the root when subtrees are disjoint)
  // and reparents every node in, world-position-preserved. So the only gate is
  // that no node is `rootOnly` (a slice can't become a wrapper's child).
  const canWrap =
    canEditSelection &&
    hasSelection &&
    nodes.every((n) => !getParentingConfig(n).rootOnly);
  // "Wrap in group" shares wrap-in-frame's eligibility exactly — both wrap the
  // same selection into a new container; only the container type differs.
  const canGroup = canWrap;
  const canUngroup =
    canEditSelection &&
    hasSelection &&
    nodes.every((n) => getParentingConfig(n).unwrappable);
  const canConvertToSection =
    canEditSelection &&
    hasSelection &&
    graph != null &&
    nodes.every(
      (n) => n.type === 'frame' && canConvertNodeType(graph, n.id, 'section'),
    );
  const canConvertToFrame =
    canEditSelection &&
    hasSelection &&
    graph != null &&
    nodes.every(
      (n) => n.type === 'section' && canConvertNodeType(graph, n.id, 'frame'),
    );
  const eligibleIds = eligibleSceneSelectionNodeIds(selection);
  const autoLayoutAction =
    canEditSelection && graph && eligibleIds
      ? autoLayoutSelectionAction(graph, [...eligibleIds])
      : null;

  // Single-selection-only "Select all with same …" items. The focused node
  // is the lone entry in `ids`; sameness is computed against its primary
  // fill/stroke/type.
  const focused = ids.length === 1 ? (nodes[0] ?? null) : null;
  const canSelectSameType = focused != null;
  const canSelectSameFill =
    focused != null &&
    hasComponent(focused, 'fills') &&
    focused.components.fills.fills.length > 0;
  const canSelectSameStroke =
    focused != null &&
    hasComponent(focused, 'strokes') &&
    focused.components.strokes.strokes.length > 0;

  const canExport = hasSelection;
  const canOpenInBrowser = canOpenNodesInBrowser({
    nodes,
    targetCount: selection.targets.size,
  });
  const canFocus =
    graph != null &&
    resolveFocusFrame(focusAnchorIds(selection.targets.values()), graph) !==
      null;

  const canReorderLayers =
    canEditSelection && hasSelection && eligibleIds !== null;

  const hasAnyAction =
    canReorderLayers ||
    canWrap ||
    canGroup ||
    canUngroup ||
    autoLayoutAction !== null ||
    canConvertToSection ||
    canConvertToFrame ||
    canSelectSameFill ||
    canSelectSameStroke ||
    canSelectSameType ||
    canExport ||
    canOpenInBrowser ||
    canFocus;

  const actions: CanvasContextMenuActions = {
    reorderLayers: (direction) =>
      void reorderLayersFromSelection(direction, canvas ?? undefined),
    wrapInContainer: () =>
      wrapInContainerFromSelection('frame', canvas ?? undefined),
    wrapInGroup: () =>
      wrapInContainerFromSelection('group', canvas ?? undefined),
    convertToSection: () =>
      convertNodeTypeFromSelection('section', canvas ?? undefined),
    convertToFrame: () =>
      convertNodeTypeFromSelection('frame', canvas ?? undefined),
    ungroup: () => unwrapContainerFromSelection(canvas ?? undefined),
    addAutoLayout: () => void addAutoLayoutFromSelection(canvas ?? undefined),
    removeAutoLayout: () =>
      void removeAutoLayoutFromSelection(canvas ?? undefined),
    selectAllWithSameFill: () => {
      if (!graph || !focused) return;
      setSelection(
        nodeSceneTargets(findNodesWithSame(graph, focused.id, 'fill')),
      );
    },
    selectAllWithSameStroke: () => {
      if (!graph || !focused) return;
      setSelection(
        nodeSceneTargets(findNodesWithSame(graph, focused.id, 'stroke')),
      );
    },
    selectAllWithSameType: () => {
      if (!graph || !focused) return;
      setSelection(
        nodeSceneTargets(findNodesWithSame(graph, focused.id, 'type')),
      );
    },
    export: () => void exportSelectionFromContext(canvas ?? undefined),
    openInBrowser: () => openBrowser(ids, graph, canvas),
    openInFocus: () => void openSelectionInFocus(canvas ?? undefined),
  };

  const value: CanvasContextMenuValue = {
    state: { ids, nodes },
    actions,
    meta: {
      canReorderLayers,
      canWrap,
      canGroup,
      canConvertToSection,
      canConvertToFrame,
      canUngroup,
      autoLayoutAction,
      canSelectSameFill,
      canSelectSameStroke,
      canSelectSameType,
      canExport,
      canOpenInBrowser,
      canFocus,
      hasAnyAction,
    },
  };

  return (
    <CanvasContextMenuContext value={value}>
      {children}
    </CanvasContextMenuContext>
  );
}
