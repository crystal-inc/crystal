import {
  asPureReference,
  type PropertySourceTarget,
} from '@repo/engine/tokens';
import type { SceneTarget } from '@repo/engine/scene';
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
  return doc.valueSourceIndex
    .getConsumersForSceneTarget(pageId, sceneTarget)
    .some((address) => {
      const source = doc.valueSourceIndex.getSource(address);
      return (
        source?.subField !== undefined &&
        asPureReference(source.source) === tokenPath
      );
    });
}
