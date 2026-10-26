import { useMemo } from 'react';
import {
  bindingTargetKey,
  isPropertySourceTarget,
  readTextFillSource,
  type BindingTarget,
} from '@repo/engine/tokens';
import {
  resolveSceneTarget,
  textRangeReferenceForTarget,
  sceneTargetKey,
  type SceneTarget,
} from '@repo/engine/scene';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useSceneGraph } from '../../hooks/useSelectedScene';
import { useScenePageId } from '../../hooks';
import { useCanvasSceneStore } from '../../hooks/useCanvasState';
import { getBindingForTarget } from '../sources/valueSources';
import { useNodeValueSources } from './useNodeValueSources';

/** Read a field's effective source, including semantic text Fill range ownership. */
export function useValueSource(
  nodeId: string | undefined,
  target: BindingTarget | undefined,
  sceneTarget?: SceneTarget,
) {
  const bindings = useNodeValueSources(nodeId ?? '');
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const pageId = useScenePageId();
  const sceneVersion = useCanvasSceneStore((state) => state.version);
  const exactSceneTarget =
    sceneTarget ?? (nodeId ? { kind: 'node' as const, nodeId } : undefined);
  const exactSceneTargetKey = exactSceneTarget
    ? sceneTargetKey(exactSceneTarget)
    : '';
  const targetKey = target ? bindingTargetKey(target) : '';
  return useMemo(() => {
    if (!nodeId || !target) return undefined;
    if (pageId && exactSceneTarget && isPropertySourceTarget(target)) {
      if (target.kind === 'fill' && graph) {
        const resolved = resolveSceneTarget({
          pageId,
          graph,
          components: doc.componentIndex,
          target: exactSceneTarget,
        });
        if (resolved?.node.components.text)
          return readTextFillSource(
            resolved.node,
            target,
            textRangeReferenceForTarget(resolved),
          );
      }
      return doc.valueSourceIndex.getSource({
        pageId,
        sceneTarget: exactSceneTarget,
        bindingTarget: target,
      });
    }
    return getBindingForTarget(bindings, target);
    // Stable semantic keys keep this lookup reactive without depending on
    // freshly allocated target objects from the panel presentation model.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    bindings,
    doc,
    exactSceneTargetKey,
    graph,
    nodeId,
    pageId,
    sceneVersion,
    targetKey,
  ]);
}
