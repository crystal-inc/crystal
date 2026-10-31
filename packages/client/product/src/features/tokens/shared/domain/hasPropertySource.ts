import {
  asPureReference,
  compositePropertySourceTargetForBinding,
  type PropertySourceTarget,
} from '@repo/engine/tokens';
import { resolveSceneTarget, type SceneTarget } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';

/**
 * Whether `target` on `sceneTarget` is driven by a pure reference to
 * `tokenPath`. A composite target counts when any of its sub-field sources
 * references the Token.
 */
export function hasPropertySource(
  doc: WorkspaceDoc,
  pageId: string,
  sceneTarget: SceneTarget,
  target: PropertySourceTarget,
  tokenPath: string,
): boolean {
  if (target.kind !== 'composite') {
    const source = doc.valueSourceIndex.getSource({
      pageId,
      sceneTarget,
      bindingTarget: target,
    });
    return asPureReference(source?.source ?? '') === tokenPath;
  }
  const page =
    target.property === 'effect.all' && target.effectKey === undefined
      ? doc.getPages().find((candidate) => candidate.id === pageId)
      : undefined;
  const effectKey =
    target.property === 'effect.all'
      ? (target.effectKey ??
        (page
          ? resolveSceneTarget({
              pageId,
              graph: page.sceneGraph,
              components: doc.componentIndex,
              target: sceneTarget,
            })?.node.components.effects?.effects[target.itemIndex ?? 0]
              ?.referenceId
          : undefined))
      : undefined;
  return doc.valueSourceIndex
    .getConsumersForSceneTarget(pageId, sceneTarget)
    .some((address) => {
      const source = doc.valueSourceIndex.getSource(address);
      const owner = compositePropertySourceTargetForBinding(
        address.bindingTarget,
      );
      if (owner?.property !== target.property) return false;
      if (target.property === 'effect.all') {
        if (owner.property !== 'effect.all' || owner.effectKey !== effectKey)
          return false;
      }
      return (
        source?.subField !== undefined &&
        asPureReference(source.source) === tokenPath
      );
    });
}
