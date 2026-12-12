import {
  createSetPropertyIntent,
  planEditIntent,
} from '@repo/engine/operations';
import { componentFieldTarget, type BaseNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
import type { CanvasSession } from '../../workspace/canvasSession';
import { readCanvasSelectionOperation } from './canvasSelectionOperation';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { eligibleSceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { commitEditIntents } from '@/features/editor/core/workspace/semanticEdits';

/** The on/off appearance flags a selection toggles as a whole. */
export type AppearanceToggle = 'visible' | 'locked';

const VISIBLE = componentFieldTarget('appearance', ['visible']);
const LOCKED = componentFieldTarget('appearance', ['locked']);

interface ToggleRule {
  readonly property: typeof VISIBLE | typeof LOCKED;
  /** The value every selected layer takes, decided from the selection. */
  readonly next: (nodes: readonly BaseNode[]) => boolean;
  readonly label: (value: boolean) => string;
}

const RULES: Record<AppearanceToggle, ToggleRule> = {
  // Any visible layer hides the selection; an all-hidden one is shown.
  visible: {
    property: VISIBLE,
    next: (nodes) => nodes.every((node) => !node.components.appearance.visible),
    label: (show) => (show ? 'Show selection' : 'Hide selection'),
  },
  // Any unlocked layer locks the selection; an all-locked one is unlocked.
  locked: {
    property: LOCKED,
    next: (nodes) => nodes.some((node) => !node.components.appearance.locked),
    label: (lock) => (lock ? 'Lock selection' : 'Unlock selection'),
  },
};

/**
 * Show/hide (Shift+Cmd/Ctrl+H) or lock/unlock (Shift+Cmd/Ctrl+L) the
 * selection: the same write the layers row's eye and padlock commit, applied
 * to every selected layer. Layers the engine refuses to edit (its property
 * decision: instance layers, read-only, and for visibility a lock) are left as
 * they are. One labelled workspace action, so one undo step.
 */
export async function toggleAppearanceFromSelection(
  field: AppearanceToggle,
  canvas?: CanvasSession,
): Promise<void> {
  const source = readCanvasSelectionOperation(canvas);
  const graph = source?.graph;
  if (!source || !graph) return;
  const selectedIds = eligibleSceneSelectionNodeIds(source.selection);
  if (!selectedIds || selectedIds.size === 0) return;
  const doc = source.context?.doc ?? getCurrentDoc();
  const page = source.context?.page ?? (doc && findScenePage(doc, graph));
  if (!doc || !page) return;

  const rule = RULES[field];
  const nodes = [...selectedIds].flatMap((id) => graph.getNode(id) ?? []);
  const value = rule.next(nodes);
  const planning = {
    pageId: page.id,
    graph,
    components: doc.componentIndex,
  };
  const intents = nodes
    .filter((node) => node.components.appearance[field] !== value)
    .map((node) =>
      createSetPropertyIntent(nodeSceneTarget(node.id), rule.property, value),
    )
    .filter((intent) => planEditIntent(planning, intent).ok);
  await commitEditIntents(
    rule.label(value),
    intents,
    graph,
    undefined,
    source.context?.captureSelection,
    true,
    source.context,
  );
}
