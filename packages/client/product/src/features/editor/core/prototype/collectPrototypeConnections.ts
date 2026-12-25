import { getNodeWorldCorners, type Bounds } from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import {
  prototypeActionTarget,
  type PrototypeAction,
  type PrototypeOverlayPosition,
  type PrototypeTrigger,
} from '@repo/engine/nodes';
import { isPrototypeScreen, prototypeOf, rootOf } from './prototypeTypes';

/** One interaction as the canvas draws it, in world space. */
export interface PrototypeConnection {
  readonly key: string;
  readonly sourceId: string;
  readonly interactionId: string;
  readonly action: PrototypeAction['kind'];
  readonly trigger: PrototypeTrigger;
  /** Where an `open-overlay` places its screen; `null` for every other action. */
  readonly overlayPosition: PrototypeOverlayPosition | null;
  /** The world box of the element the interaction sits on. */
  readonly sourceBox: Bounds;
  /** The top-level node the element sits on (itself when it is one). */
  readonly sourceScreenId: string;
  /** That node's world box. */
  readonly sourceScreenBox: Bounds;
  /** The screen it leads to; `null` for back / close overlay. */
  readonly targetId: string | null;
  /** That screen's world box; `null` when it leads nowhere, or to no screen of this page. */
  readonly targetBox: Bounds | null;
}

/** A screen that starts a flow, and the flow's name. */
export interface PrototypeFlowStartMark {
  readonly frameId: string;
  readonly name: string;
  readonly box: Bounds;
}

export interface PrototypeCanvasMarks {
  readonly connections: readonly PrototypeConnection[];
  readonly flowStarts: readonly PrototypeFlowStartMark[];
}

/** A node's world box: the axis-aligned bounds of its turned, skewed corners. */
export function worldBox(graph: SceneGraphLike, id: string): Bounds | null {
  const corners = getNodeWorldCorners(graph, id);
  if (!corners) return null;
  const xs = corners.map(({ x }) => x);
  const ys = corners.map(({ y }) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/**
 * What the prototype overlay draws for the given prototype-bearing nodes: a
 * connection per interaction (broken when its target is no screen, which the
 * player ignores: `isPrototypeScreen`) and a start
 * mark per flow start. Only the named nodes and their targets are read.
 */
export function collectPrototypeConnections(
  graph: SceneGraphLike,
  sourceIds: readonly string[],
): PrototypeCanvasMarks {
  const connections: PrototypeConnection[] = [];
  const flowStarts: PrototypeFlowStartMark[] = [];
  const screenBoxes = new Map<string, Bounds | null>();
  const screenBox = (id: string) => {
    if (!screenBoxes.has(id)) screenBoxes.set(id, worldBox(graph, id));
    return screenBoxes.get(id)!;
  };
  for (const sourceId of sourceIds) {
    const prototype = prototypeOf(graph.getNode(sourceId));
    const sourceBox = prototype ? worldBox(graph, sourceId) : null;
    if (!prototype || !sourceBox) continue;
    const sourceScreenId = rootOf(graph, sourceId) ?? sourceId;
    const sourceScreenBox =
      sourceScreenId === sourceId
        ? sourceBox
        : (screenBox(sourceScreenId) ?? sourceBox);
    // A flow start left on a layer that is no longer a screen starts nothing.
    if (prototype.flowStart && isPrototypeScreen(graph.getNode(sourceId))) {
      flowStarts.push({
        frameId: sourceId,
        name: prototype.flowStart.name,
        box: sourceBox,
      });
    }
    for (const { id, trigger, action } of prototype.interactions) {
      const targetId = prototypeActionTarget(action);
      connections.push({
        key: `${sourceId}:${id}`,
        sourceId,
        interactionId: id,
        action: action.kind,
        trigger,
        overlayPosition:
          action.kind === 'open-overlay' ? action.position : null,
        sourceBox,
        sourceScreenId,
        sourceScreenBox,
        targetId,
        targetBox:
          targetId !== null && isPrototypeScreen(graph.getNode(targetId))
            ? screenBox(targetId)
            : null,
      });
    }
  }
  return { connections, flowStarts };
}

/**
 * The connections of a page seen from far away: one link per pair of screens
 * instead of one per interaction, with how many interactions it stands for.
 * A connection whose screen is gone joins its screen's broken link; back and
 * close overlay lead nowhere and draw no link.
 */
export interface PrototypeScreenLink {
  readonly key: string;
  readonly sourceScreenId: string;
  readonly sourceBox: Bounds;
  readonly targetId: string;
  /** `null` when the target is no screen of this page. */
  readonly targetBox: Bounds | null;
  readonly count: number;
  /** The first interaction it stands for, in page order: what a click on it focuses. */
  readonly first: PrototypeConnection;
}

export function mergeScreenConnections(
  connections: readonly PrototypeConnection[],
): PrototypeScreenLink[] {
  const links = new Map<string, PrototypeScreenLink>();
  for (const connection of connections) {
    if (connection.targetId === null) continue;
    const key = `${connection.sourceScreenId}\u0000${connection.targetId}`;
    const link = links.get(key);
    links.set(
      key,
      link
        ? { ...link, count: link.count + 1 }
        : {
            key,
            sourceScreenId: connection.sourceScreenId,
            sourceBox: connection.sourceScreenBox,
            targetId: connection.targetId,
            targetBox: connection.targetBox,
            count: 1,
            first: connection,
          },
    );
  }
  return [...links.values()];
}
