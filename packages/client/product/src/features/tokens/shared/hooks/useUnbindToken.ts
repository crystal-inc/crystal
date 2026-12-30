import { useCallback } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { notifyFailure } from '@/shared/notifyFailure';
import {
  asPureReference,
  bindingTargetKey,
  parseBindingTargetKey,
  compositePropertySourceTargetForToken,
  compositePropertySourceTargetForBinding,
  isPropertySourceTarget,
  type BindingTarget,
  type PropertySourceTarget,
  type TokenType,
} from '@repo/engine/tokens';
import {
  sceneTargetKey,
  type ResolvedSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import { setPropertySource, type WorkspaceDoc } from '@repo/workspace';
import {
  isTokenApplied,
  removeToken,
} from '@/features/editor/core/operations/values';
import { useScenePageId } from '@/features/editor/core/hooks';
import { useTokenTargetSelection } from './useTokenTargetSelection';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { writePropertySources } from '@/features/editor/core/tokens/tokenGeometryPropagation';
import { countNoun } from '@/shared/utils/countNoun';
import { hasPropertySource } from '../domain/hasPropertySource';

export interface UnbindResult {
  readonly removed: number;
  readonly total: number;
}

export interface UnbindOptions {
  /** Unbind only this target per node; omitted = every target bound to the Token. */
  readonly target?: (node: BaseNode) => BindingTarget | undefined;
}

type UnbindStep =
  | {
      readonly kind: 'property-source';
      readonly sceneTarget: SceneTarget;
      readonly target: PropertySourceTarget;
    }
  | {
      readonly kind: 'legacy';
      readonly nodeId: string;
      readonly target: BindingTarget | undefined;
    };

function planUnbind(
  doc: WorkspaceDoc,
  pageId: string,
  selected: readonly ResolvedSceneTarget[],
  token: { name: string; type: TokenType },
  options: UnbindOptions | undefined,
): UnbindStep[] {
  const steps: UnbindStep[] = [];
  const composite = compositePropertySourceTargetForToken(token.type);
  for (const { node, target: sceneTarget } of selected) {
    const bindings = Object.entries(
      node.components.valueSources?.sources ?? {},
    ).flatMap(([key, source]) => {
      try {
        return [{ bindingTarget: parseBindingTargetKey(key), source }];
      } catch {
        return [];
      }
    });
    if (composite?.property === 'effect.all') {
      const seen = new Set<string>();
      for (const { bindingTarget, source } of bindings) {
        if (
          source?.subField === undefined ||
          asPureReference(source.source) !== token.name
        )
          continue;
        const target = compositePropertySourceTargetForBinding(bindingTarget);
        if (
          target?.property !== 'effect.all' ||
          target.effectKey === undefined ||
          seen.has(target.effectKey)
        )
          continue;
        seen.add(target.effectKey);
        steps.push({ kind: 'property-source', sceneTarget, target });
      }
      continue;
    }
    if (composite !== null) {
      if (hasPropertySource(doc, pageId, sceneTarget, composite, token.name)) {
        steps.push({ kind: 'property-source', sceneTarget, target: composite });
      }
      continue;
    }
    const only = options?.target?.(node);
    let matched = false;
    for (const { bindingTarget, source } of bindings) {
      if (source === undefined || source.subField !== undefined) continue;
      if (asPureReference(source.source) !== token.name) continue;
      if (
        only !== undefined &&
        bindingTargetKey(only) !== bindingTargetKey(bindingTarget)
      ) {
        continue;
      }
      matched = true;
      if (isPropertySourceTarget(bindingTarget)) {
        steps.push({
          kind: 'property-source',
          sceneTarget,
          target: bindingTarget,
        });
      } else if (sceneTarget.kind === 'node') {
        steps.push({
          kind: 'legacy',
          nodeId: sceneTarget.nodeId,
          target: bindingTarget,
        });
      }
    }
    // A binding the index does not carry is still removable the way the old
    // toggle removed it: by the default (or explicit) target on the node,
    // but only when that key really is bound to THIS Token. `removeToken`
    // clears keys without reading them, so an unguarded fallback would erase
    // another Token's binding (or write to a node that carries nothing).
    if (
      !matched &&
      sceneTarget.kind === 'node' &&
      isTokenApplied(sceneTarget.nodeId, token, { target: only })
    ) {
      steps.push({ kind: 'legacy', nodeId: sceneTarget.nodeId, target: only });
    }
  }
  return steps;
}

/**
 * Remove a Token from the selection: every property bound to it by a pure
 * reference, or only `opts.target`. One labelled undo step; a selection that
 * carries nothing writes nothing.
 */
export function useUnbindToken() {
  const selectedTargets = useTokenTargetSelection();
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  return useCallback(
    async (
      token: { name: string; type: TokenType },
      unbind?: UnbindOptions,
    ): Promise<UnbindResult> => {
      const total = selectedTargets.length;
      if (total === 0 || pageId === undefined) return { removed: 0, total };
      const steps = planUnbind(doc, pageId, selectedTargets, token, unbind);
      if (steps.length === 0) return { removed: 0, total };
      let removed: number;
      try {
        removed = await runWorkspaceAction(
          doc,
          `Unbind ${token.name}`,
          (mutation) => {
            const touched = new Set<string>();
            writePropertySources(mutation.scene(pageId), (options) => {
              for (const step of steps) {
                if (step.kind === 'property-source') {
                  const result = setPropertySource(
                    doc,
                    mutation,
                    {
                      pageId,
                      sceneTarget: step.sceneTarget,
                      bindingTarget: step.target,
                      authoredSource: null,
                    },
                    options,
                  );
                  if (result.ok) touched.add(sceneTargetKey(step.sceneTarget));
                } else if (
                  removeToken(step.nodeId, token, { target: step.target })
                ) {
                  touched.add(step.nodeId);
                }
              }
            });
            return touched.size;
          },
        );
      } catch (error) {
        notifyFailure(
          error,
          `Could not unbind ${token.name}. Please try again.`,
        );
        return { removed: 0, total };
      }
      if (removed > 0) {
        notify(`Removed “${token.name}” from ${countNoun(removed, 'layer')}`);
      }
      return { removed, total };
    },
    [selectedTargets, doc, pageId],
  );
}
