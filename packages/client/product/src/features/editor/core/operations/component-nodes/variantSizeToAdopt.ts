import type { BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';

/**
 * The size a variant switch should give an instance, or `null` to leave its box
 * exactly as it is.
 *
 * Variants of one component can be drawn at different sizes, and nothing
 * propagates a component's size to its instances — so an instance's box is
 * otherwise indistinguishable from one the user chose. A switch is the one
 * moment where both variants are in hand and the question has an answer: an
 * instance still exactly the size the variant it is LEAVING says was never
 * resized, so it adopts the incoming variant's size. Leaving the old box behind
 * would both misdraw the instance and make it report a `size` override the user
 * never made.
 *
 * A RESIZED instance keeps its own size. That one IS the user's answer, and a
 * switch must not discard it.
 *
 * Asked by `applyVariantSwitch`, which is the only writer of `activeVariantId`
 * — the manual variant picker and the per-axis dropdowns both switch variants,
 * and an instance may not end up a different size depending on which control
 * the designer reached for. The answer is applied in the same transaction as
 * the switch, so the swap and the resize are one undo entry.
 */
export function variantSizeToAdopt(
  graph: Pick<SceneGraphLike, 'getNode'>,
  instance: BaseNode,
  outgoingVariantId: string,
  incomingVariantId: string,
): { width: number; height: number } | null {
  const outgoing = graph.getNode(outgoingVariantId);
  const incoming = graph.getNode(incomingVariantId);
  if (outgoing === undefined || incoming === undefined) return null;

  const own = instance.components.transform;
  const left = outgoing.components.transform;
  if (own.width !== left.width || own.height !== left.height) return null;

  const { width, height } = incoming.components.transform;
  return { width, height };
}
