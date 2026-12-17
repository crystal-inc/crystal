import {
  isPrototypeScreen,
  prototypeOf,
  rootOf,
  type PrototypeScene,
} from './prototypeTypes';

/** Where a play starts and what the player calls it. */
export interface PrototypeFlow {
  readonly frameId: string;
  readonly name: string;
}

/** Every named flow start on the page, in page (root) order. */
export function listPrototypeFlows(scene: PrototypeScene): PrototypeFlow[] {
  const flows: PrototypeFlow[] = [];
  for (const id of scene.getChildIds(null)) {
    const flowStart = prototypeOf(scene.getNode(id))?.flowStart;
    if (flowStart && isPrototypeScreen(scene.getNode(id)))
      flows.push({ frameId: id, name: flowStart.name });
  }
  return flows;
}

/**
 * The flow Play starts: a selected flow start (the screen a selected layer
 * sits on), else the page's first flow start, else the selected screen
 * itself, named after its frame. `null` when there is nothing to play.
 */
export function resolvePrototypeFlow(
  scene: PrototypeScene,
  selectedIds: Iterable<string>,
): PrototypeFlow | null {
  const selectedScreens: string[] = [];
  for (const id of selectedIds) {
    const root = rootOf(scene, id);
    if (root !== null && isPrototypeScreen(scene.getNode(root)))
      selectedScreens.push(root);
  }
  for (const id of selectedScreens) {
    const flowStart = prototypeOf(scene.getNode(id))?.flowStart;
    if (flowStart) return { frameId: id, name: flowStart.name };
  }
  const first = listPrototypeFlows(scene)[0];
  if (first) return first;
  const screen = selectedScreens[0];
  if (screen === undefined) return null;
  return { frameId: screen, name: scene.getNode(screen)!.name };
}
