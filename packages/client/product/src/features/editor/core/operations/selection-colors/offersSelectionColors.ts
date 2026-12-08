import { hasComponent, type BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike, SceneTarget } from '@repo/engine/scene';
import type { SelectionColor } from './collectSelectionColors';

/**
 * Whether Selection colors has anything to add to the panel.
 *
 * It gathers colours ACROSS layers, so it earns its place when the selection
 * reaches more than one — several selected layers, or one that holds others (a
 * frame or group with content, an instance of a component). A single layer
 * with nothing inside is different: its fills and strokes are already rows of
 * its own Fill and Stroke sections, and listing them again only repeats them.
 * What such a layer CAN still have is a colour no other row edits — a text run
 * coloured differently from the rest — and then the section stays.
 *
 * Across layers one colour is enough: a frame's own Fill row shows none of the
 * colours its layers paint, so this section is the only place to change them
 * together.
 */
export function offersSelectionColors(
  targets: readonly { readonly target: SceneTarget; readonly node: BaseNode }[],
  graph: SceneGraphLike,
  colors: readonly SelectionColor[],
): boolean {
  if (colors.length === 0) return false;
  return (
    reachesAcrossLayers(targets, graph) ||
    (colors.length > 1 &&
      colors.some((color) =>
        color.occurrences.some(
          (occurrence) => occurrence.kind !== 'collection',
        ),
      ))
  );
}

/**
 * Whether the selection reaches more than one layer — several selected, or
 * one that holds others — so any colour it gathers earns the section.
 */
export function reachesAcrossLayers(
  targets: readonly { readonly target: SceneTarget; readonly node: BaseNode }[],
  graph: SceneGraphLike,
): boolean {
  if (targets.length !== 1) return targets.length > 1;
  const { target, node } = targets[0]!;
  return (
    // An instance's layers are resolved from its component, not stored under it.
    hasComponent(node, 'instance') ||
    (target.kind === 'node'
      ? graph.getChildIds(target.nodeId).length > 0
      : // A layer inside an instance: its children are resolved too.
        hasComponent(node, 'children'))
  );
}
