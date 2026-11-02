import {
  asPureReference,
  bindingTargetKey,
  compositePropertySourceTargetForBinding,
  parseBindingTargetKey,
  resolvePropertySourceNode,
  type PropertySourceTarget,
} from '@repo/engine/tokens';
import { resolveSceneTarget, type SceneTarget } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';

/** Whether the effective Property is already driven by this pure reference. */
export function hasPropertySource(
  doc: WorkspaceDoc,
  pageId: string,
  sceneTarget: SceneTarget,
  target: PropertySourceTarget,
  tokenPath: string,
): boolean {
  const page = doc.getPage(pageId);
  const context = page && {
    pageId,
    graph: page.sceneGraph,
    components: doc.componentIndex,
  };
  const resolved =
    context && resolveSceneTarget({ ...context, target: sceneTarget });
  const node = resolved && resolvePropertySourceNode(context!, resolved);
  const sources = node?.components.valueSources?.sources ?? {};
  if (target.kind !== 'composite') {
    return (
      asPureReference(sources[bindingTargetKey(target)]?.source ?? '') ===
      tokenPath
    );
  }
  const effectKey =
    target.property === 'effect.all'
      ? (target.effectKey ??
        node?.components.effects?.effects[target.itemIndex ?? 0]?.referenceId)
      : undefined;
  return Object.entries(sources).some(([key, source]) => {
    let owner;
    try {
      owner = compositePropertySourceTargetForBinding(
        parseBindingTargetKey(key),
      );
    } catch {
      return false;
    }
    if (owner?.property !== target.property) return false;
    if (
      target.property === 'effect.all' &&
      (owner.property !== 'effect.all' || owner.effectKey !== effectKey)
    )
      return false;
    return (
      source.subField !== undefined &&
      asPureReference(source.source) === tokenPath
    );
  });
}
