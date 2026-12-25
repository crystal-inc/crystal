import { getNodeWorldCorners, type Point } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { PrototypePlayerState } from './prototypePlayer';
import { prototypeOf, type PrototypeScene } from './prototypeTypes';

/**
 * A place a click does something in the played prototype: the node that
 * answers it and the four corners it is DRAWN at, in world space (rotation,
 * skew and the stage's placement included).
 */
export interface PrototypeHotspot {
  readonly nodeId: string;
  readonly corners: readonly [Point, Point, Point, Point];
}

/**
 * The nodes a click can reach right now, topmost layer only: the top overlay
 * when one is open (it covers the screen and every overlay beneath), else the
 * current screen. A node is a hotspot when it carries a click interaction and
 * is visible; its descendants answer through it, so they are not listed.
 */
export function prototypeHotspotIds(
  state: PrototypePlayerState,
  scene: PrototypeScene,
): string[] {
  const root = state.overlays.at(-1)?.frameId ?? state.screen.frameId;
  const ids: string[] = [];
  const seen = new Set<string>();
  const stack = [root];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = scene.getNode(id);
    if (!node || node.components.appearance.visible === false) continue;
    const answers = prototypeOf(node)?.interactions.some(
      (interaction) => interaction.trigger.kind === 'click',
    );
    if (answers) {
      ids.push(id);
      continue;
    }
    const children = scene.getChildIds(id);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!);
  }
  return ids;
}

/** Where each hotspot is drawn in `drawn` — the scene as the canvas paints it. */
export function measurePrototypeHotspots(
  ids: readonly string[],
  drawn: SceneGraphLike,
): PrototypeHotspot[] {
  const hotspots: PrototypeHotspot[] = [];
  for (const nodeId of ids) {
    const corners = getNodeWorldCorners(drawn, nodeId);
    if (corners) hotspots.push({ nodeId, corners });
  }
  return hotspots;
}

/** Whether two hotspot lists draw the same thing. */
export function sameHotspots(
  a: readonly PrototypeHotspot[],
  b: readonly PrototypeHotspot[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  return a.every((hotspot, index) => {
    const other = b[index]!;
    return (
      hotspot.nodeId === other.nodeId &&
      hotspot.corners.every(
        (corner, i) =>
          corner.x === other.corners[i]!.x && corner.y === other.corners[i]!.y,
      )
    );
  });
}
