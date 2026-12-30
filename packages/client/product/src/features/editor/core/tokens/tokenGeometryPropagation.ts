import type { SceneGraphLike } from '@repo/engine/scene';
import type { BindingTarget } from '@repo/engine/tokens';
import { materializeSceneGeometry } from '@repo/renderer';
import type {
  ConsumerAddress,
  ValueSourcePropagationOptions,
} from '@repo/workspace';

function affectsAutoLayoutGeometry(target: BindingTarget): boolean {
  if (target.kind === 'layout' || target.kind === 'appearance-visibility') {
    return true;
  }
  if (target.kind === 'transform') {
    return (
      target.field === 'width' ||
      target.field === 'height' ||
      target.field === 'rotation' ||
      target.field === 'minWidth' ||
      target.field === 'maxWidth' ||
      target.field === 'minHeight' ||
      target.field === 'maxHeight'
    );
  }
  if (target.kind === 'stroke') {
    return (
      target.field === 'width' ||
      target.field === 'paint' ||
      target.field === 'opacity'
    );
  }
  if (target.kind === 'borderSide') return target.aspect === 'width';
  if (target.kind === 'text') {
    return (
      target.field === 'content' ||
      target.field === 'fontFamily' ||
      target.field === 'fontSize' ||
      target.field === 'fontWeight' ||
      target.field === 'lineHeight' ||
      target.field === 'letterSpacing' ||
      target.field === 'paragraphSpacing' ||
      target.field === 'paragraphIndent' ||
      target.field === 'textCase'
    );
  }
  return false;
}

/** Materialize the geometry affected by successful Property-source writes. */
export function materializeTokenDrivenGeometry(
  graph: SceneGraphLike,
  consumers: readonly ConsumerAddress[],
): void {
  const invalidatedIds = new Set<string>();
  for (const consumer of consumers) {
    if (!affectsAutoLayoutGeometry(consumer.bindingTarget)) continue;
    // Descendant occurrence geometry is derived by the component-aware wire
    // projection. A node-target instance still participates in its physical
    // parent's layout, so its visibility/size must invalidate that island.
    if (consumer.sceneTarget.kind === 'instance-layer') continue;
    invalidatedIds.add(consumer.sceneTarget.nodeId);
  }
  if (invalidatedIds.size > 0) {
    materializeSceneGeometry(graph, [...invalidatedIds]);
  }
}

/**
 * Write the Property sources of many layers as one document change, then settle
 * the geometry they drive once.
 */
export function writePropertySources(
  graph: SceneGraphLike,
  write: (options: ValueSourcePropagationOptions) => void,
): void {
  const resolved: ConsumerAddress[] = [];
  graph.batchUpdate(() =>
    write({
      onConsumersResolved: (_pageId, _graph, consumers) => {
        resolved.push(...consumers);
      },
    }),
  );
  materializeTokenDrivenGeometry(graph, resolved);
}

/** Settle token-driven semantic edits through the canonical Flex reflow seam. */
export const TOKEN_GEOMETRY_PROPAGATION: ValueSourcePropagationOptions = {
  onConsumersResolved: (_pageId, graph, consumers) => {
    materializeTokenDrivenGeometry(graph, consumers);
  },
};
