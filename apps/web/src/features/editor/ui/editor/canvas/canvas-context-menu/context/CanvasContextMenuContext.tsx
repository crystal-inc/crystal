import { createContext, use, type ReactNode } from 'react';
import { canConvertNodeType } from '@repo/engine/operations';
import { getParentingConfig } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { wrapInContainerFromSelection } from '@/features/editor/core/operations/interactive/wrapInContainerFromSelection';
import { unwrapContainerFromSelection } from '@/features/editor/core/operations/interactive/unwrapContainerFromSelection';
import { convertSelectionToFrame } from '@/features/editor/core/operations/interactive/convertSelectionToFrame';
import { convertSelectionToSection } from '@/features/editor/core/operations/interactive/convertSelectionToSection';

interface State {
  ids: readonly string[];
  nodes: readonly BaseNode[];
}

interface Actions {
  wrapInContainer: () => void;
  convertToSection: () => void;
  convertToFrame: () => void;
  ungroup: () => void;
}

interface Meta {
  canWrap: boolean;
  canConvertToSection: boolean;
  canConvertToFrame: boolean;
  canUngroup: boolean;
  /** True when at least one of the four built-in actions is eligible. Read
   *  by `Trigger` (capture-phase gate) and `Content` (conditional render). */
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
    throw new Error('useCanvasContextMenu must be used inside <CanvasContextMenu.Root>');
  }
  return ctx;
}

/**
 * Computes selection-derived state, action handlers, and per-action
 * eligibility (meta) for the canvas context menu. Consumers compose only
 * the action subcomponents they need; the gate booleans live in meta so
 * each item can render conditionally without re-deriving logic.
 */
export function CanvasContextMenuProvider({ children }: { children: ReactNode }) {
  const selectedIds = useSelectionStore((s) => s.selectedIds);
  const graph = useSceneStore((s) => s.graph);

  const ids = [...selectedIds];
  const nodes = graph ? ids.map((id) => graph.getNode(id)).filter((n) => n != null) : [];
  const hasSelection = nodes.length > 0;

  // `wrapInContainer` no-ops unless all wrapped nodes share the same parent,
  // so the menu hides "Wrap in frame" when the selection crosses parents to
  // avoid a click that would do nothing.
  const sharedParent = hasSelection && nodes.every((n) => (n.parentId ?? null) === (nodes[0]!.parentId ?? null));
  const canWrap = hasSelection && sharedParent && nodes.every((n) => !getParentingConfig(n).rootOnly);
  const canUngroup = hasSelection && nodes.every((n) => getParentingConfig(n).unwrappable);
  const canConvertToSection =
    hasSelection && graph != null && nodes.every((n) => n.type === 'frame' && canConvertNodeType(graph, n.id, 'section'));
  const canConvertToFrame =
    hasSelection && graph != null && nodes.every((n) => n.type === 'section' && canConvertNodeType(graph, n.id, 'frame'));
  const hasAnyAction = canWrap || canUngroup || canConvertToSection || canConvertToFrame;

  const actions: Actions = {
    wrapInContainer: () => wrapInContainerFromSelection('frame'),
    convertToSection: () => convertSelectionToSection(),
    convertToFrame: () => convertSelectionToFrame(),
    ungroup: () => unwrapContainerFromSelection(),
  };

  const value: ContextValue = {
    state: { ids, nodes },
    actions,
    meta: { canWrap, canConvertToSection, canConvertToFrame, canUngroup, hasAnyAction },
  };

  return (
    <CanvasContextMenuContext value={value}>{children}</CanvasContextMenuContext>
  );
}
