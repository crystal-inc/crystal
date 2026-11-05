import {
  asPureReference,
  asTokenResolutionContext,
  effectTargetIndex,
  bindingTargetKey,
  compositePropertySourceTargetForBinding,
  parseBindingTargetKey,
  resolvePropertySourceNode,
  type PropertySourceTarget,
} from '@repo/engine/tokens';
import { resolveSceneTarget, type SceneTarget } from '@repo/engine/scene';
import {
  getNodeAwareResolutionSnapshot,
  type WorkspaceDoc,
} from '@repo/workspace';
import { resolveEffectTokenType } from './effectTokenType';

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
  let effectKey: string | undefined;
  if (target.property === 'effect.all') {
    const effects = node?.components.effects?.effects ?? [];
    if (target.effectKey === undefined && target.itemIndex === undefined) {
      const snapshot = getNodeAwareResolutionSnapshot(doc, pageId, sceneTarget);
      const token = snapshot.flatContext.get(tokenPath);
      const type =
        token &&
        resolveEffectTokenType(
          token.value,
          asTokenResolutionContext(
            snapshot.flatContext,
            doc.tokenStore.getBaseFontSize(),
          ),
        );
      if (type === undefined) return false;
      effectKey =
        effects[effectTargetIndex(effects, target, type)]?.referenceId;
    } else {
      effectKey = effects[effectTargetIndex(effects, target)]?.referenceId;
    }
    if (effectKey === undefined) return false;
  }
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
