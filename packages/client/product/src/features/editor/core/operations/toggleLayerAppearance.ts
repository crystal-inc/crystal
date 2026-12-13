import {
  componentFieldTarget,
  resolveEditDecision,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  createSetPropertyIntent,
  planEditIntent,
} from '@repo/engine/operations';
import type { SceneGraphLike, SceneTarget } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { findScenePage } from '../engine/scenePage';
import type { SelectionSnapshot } from '../workspace/selectionSnapshot';
import { commitEditIntents } from '../workspace/semanticEdits';
import type { WorkspaceSceneContext } from '../workspace/workspaceSceneContext';

/** The on/off appearance flags a layer, or a selection of them, toggles. */
export type AppearanceToggle = 'visible' | 'locked';

/** One layer to toggle: its address and the node it shows. */
export interface AppearanceLayer {
  readonly target: SceneTarget;
  readonly node: BaseNode;
}

/** Who the toggle names in its undo label: one Layers row, or the selection. */
export type AppearanceToggleSubject = 'layer' | 'selection';

const VISIBLE = componentFieldTarget('appearance', ['visible']);
const LOCKED = componentFieldTarget('appearance', ['locked']);

interface ToggleRule {
  readonly property: typeof VISIBLE | typeof LOCKED;
  /** The value every layer takes, decided from all of them together. */
  readonly next: (nodes: readonly BaseNode[]) => boolean;
  readonly label: (value: boolean, subject: AppearanceToggleSubject) => string;
}

const RULES: Record<AppearanceToggle, ToggleRule> = {
  // Any visible layer hides them all; all-hidden ones are shown.
  visible: {
    property: VISIBLE,
    next: (nodes) => nodes.every((node) => !node.components.appearance.visible),
    label: (show, subject) => `${show ? 'Show' : 'Hide'} ${subject}`,
  },
  // Any unlocked layer locks them all; all-locked ones are unlocked.
  locked: {
    property: LOCKED,
    next: (nodes) => nodes.some((node) => !node.components.appearance.locked),
    label: (lock, subject) => `${lock ? 'Lock' : 'Unlock'} ${subject}`,
  },
};

/**
 * Whether the engine's property decision lets this layer's flag be toggled at
 * all. A lock never refuses it (a lock protects the canvas only); an instance
 * layer's lock is refused, because locking is not something an instance
 * overrides, so a Layers row shows no padlock to press there.
 */
export function canToggleLayerAppearance(
  field: AppearanceToggle,
  layer: AppearanceLayer,
): boolean {
  return resolveEditDecision({
    property: RULES[field].property,
    targets: [{ target: layer.target, node: layer.node }],
  }).enabled;
}

/** The undo label the toggle of these layers commits under. */
export function layerAppearanceToggleLabel(
  field: AppearanceToggle,
  nodes: readonly BaseNode[],
  subject: AppearanceToggleSubject,
): string {
  const rule = RULES[field];
  return rule.label(rule.next(nodes), subject);
}

/**
 * Show/hide or lock/unlock layers as one: the Layers row's eye and padlock
 * (one layer) and Shift+Cmd/Ctrl+H / Shift+Cmd/Ctrl+L (the selection). Every
 * layer takes the value decided from all of them; a layer the engine's
 * property decision refuses (an instance layer's lock, a read-only document)
 * is left as it is. One labelled workspace action, so one undo step.
 */
export async function toggleLayerAppearance(
  field: AppearanceToggle,
  layers: readonly AppearanceLayer[],
  scene: {
    readonly graph: SceneGraphLike;
    readonly doc: WorkspaceDoc;
    readonly subject: AppearanceToggleSubject;
    readonly captureSelection?: () => SelectionSnapshot;
    readonly context?: WorkspaceSceneContext;
  },
): Promise<void> {
  const { graph, doc } = scene;
  const page = scene.context?.page ?? findScenePage(doc, graph);
  if (!page || layers.length === 0) return;
  const rule = RULES[field];
  const value = rule.next(layers.map((layer) => layer.node));
  const planning = { pageId: page.id, graph, components: doc.componentIndex };
  const intents = layers
    .filter((layer) => layer.node.components.appearance[field] !== value)
    .map((layer) =>
      createSetPropertyIntent(layer.target, rule.property, value),
    )
    .filter((intent) => planEditIntent(planning, intent).ok);
  await commitEditIntents(
    rule.label(value, scene.subject),
    intents,
    graph,
    doc,
    scene.captureSelection,
    true,
    scene.context,
  );
}
