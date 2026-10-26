import { reorderLayersFromSelection } from '@/features/editor/core/operations/interactive/reorderLayersFromSelection';
import type { LayerOrderDirection } from '@/features/editor/core/operations/reorderLayers';
import { isSceneSelectionEditable } from '@/features/editor/core/selection/selectionEditDecision';
import { createContext, use, type ReactNode } from 'react';
import { useOpenBrowserBeside } from '@/features/editor/ui/editor/components/useOpenBrowserBeside';
import { canConvertNodeType } from '@repo/engine/operations';
import { getParentingConfig, hasComponent } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { wrapInContainerFromSelection } from '@/features/editor/core/operations/interactive/wrapInContainerFromSelection';
import { unwrapContainerFromSelection } from '@/features/editor/core/operations/interactive/unwrapContainerFromSelection';
import { convertNodeTypeFromSelection } from '@/features/editor/core/operations/interactive/convertNodeTypeFromSelection';
import { openSelectionInBrowser } from '@/features/editor/core/operations/interactive/openSelectionInBrowser';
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

interface State {
  ids: readonly string[];
  nodes: readonly BaseNode[];
}

interface Actions {
  reorderLayers: (direction: LayerOrderDirection) => void;
  wrapInContainer: () => void;
  wrapInGroup: () => void;
  convertToSection: () => void;
  convertToFrame: () => void;
  ungroup: () => void;
  addAutoLayout: () => void;
  removeAutoLayout: () => void;
  selectAllWithSameFill: () => void;
  selectAllWithSameStroke: () => void;
  selectAllWithSameType: () => void;
  export: () => void;
  openInBrowser: () => void;
  openInFocus: () => void;
}

interface Meta {
  canReorderLayers: boolean;
  canWrap: boolean;
  /** True under the same predicate as `canWrap` (no `rootOnly` node in the
   *  selection). Gates "Wrap in group". */
  canGroup: boolean;
  canConvertToSection: boolean;
  canConvertToFrame: boolean;
  canUngroup: boolean;
  autoLayoutAction: 'add' | 'remove' | null;
  /** True when there's exactly one node selected AND it carries a non-empty
   *  fills collection. Gates "Select all with same fill". */
  canSelectSameFill: boolean;
  /** True when there's exactly one node selected AND it carries a non-empty
   *  strokes collection. Gates "Select all with same stroke". */
  canSelectSameStroke: boolean;
  /** True when there's exactly one node selected. Gates "Select all with
   *  same type". */
  canSelectSameType: boolean;
  /** True when the selection is non-empty. Gates "Export…" (any node is
   *  exportable — SVG always, PNG/JPG via render-core). */
  canExport: boolean;
  canOpenInBrowser: boolean;
  /** True when the selection resolves to one top-level frame. Gates "Focus". */
  canFocus: boolean;
  /** True when at least one of the action items is eligible. Read by
   *  `Trigger` (capture-phase gate) and `Content` (conditional render). */
  hasAnyAction: boolean;
}

interface ContextValue {
  state: State;
  actions: Actions;
  meta: Meta;
}

const CanvasContextMenuContext = createContext<ContextValue | null>(null);

export function useCanvasContextMenu(): ContextValue {
  const ctx = use(CanvasContextMenuContext);
  if (!ctx) {
    throw new Error(
      'useCanvasContextMenu must be used inside <CanvasContextMenu.Root>',
    );
  }
  return ctx;
}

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
  const openBrowser = useOpenBrowserBeside();
  const selection = useSelectionStore((s) => s.selection);
  const setSelection = useSelectionStore((s) => s.setSelection);
  const graph = useSceneStore((s) => s.graph);

  const ids = [...sceneSelectionNodeIds(selection)];
  const nodes = graph
    ? ids.map((id) => graph.getNode(id)).filter((n) => n != null)
    : [];
  const hasSelection = nodes.length > 0;
  const canEditSelection = isSceneSelectionEditable(selection);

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
    canExport;

  const actions: Actions = {
    reorderLayers: (direction) => void reorderLayersFromSelection(direction),
    wrapInContainer: () => wrapInContainerFromSelection('frame'),
    wrapInGroup: () => wrapInContainerFromSelection('group'),
    convertToSection: () => convertNodeTypeFromSelection('section'),
    convertToFrame: () => convertNodeTypeFromSelection('frame'),
    ungroup: () => unwrapContainerFromSelection(),
    addAutoLayout: () => void addAutoLayoutFromSelection(),
    removeAutoLayout: () => void removeAutoLayoutFromSelection(),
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
    export: () => void exportSelectionFromContext(),
    openInBrowser: () =>
      void openSelectionInBrowser(
        (document) => openBrowser(null, document),
        canvas ?? undefined,
      ),
    openInFocus: () => void openSelectionInFocus(canvas ?? undefined),
  };

  const value: ContextValue = {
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
