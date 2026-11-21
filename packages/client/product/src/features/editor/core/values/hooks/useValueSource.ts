import { useMemo, useSyncExternalStore } from 'react';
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
import { useSceneTargetRevision } from '../../hooks/useSceneTargetRevision';
import type { ValueSource } from '@repo/engine/nodes';

const NO_TARGETS: readonly SceneTarget[] = [];

/** Read a field's effective source, including semantic text Fill range ownership. */
export function useValueSource(
  nodeId: string | undefined,
  target: BindingTarget | undefined,
  sceneTarget?: SceneTarget,
) {
  const doc = useWorkspaceDoc();
  const graph = useSceneGraph();
  const pageId = useScenePageId();
  const exactSceneTarget =
    sceneTarget ?? (nodeId ? { kind: 'node' as const, nodeId } : undefined);
  const exactSceneTargetKey = exactSceneTarget
    ? sceneTargetKey(exactSceneTarget)
    : '';
  const targetKey = target ? bindingTargetKey(target) : '';
  const fillTarget =
    !!nodeId && !!pageId && target?.kind === 'fill' && !!exactSceneTarget;
  // A Fill may resolve through a text range or an instance's component source;
  // those inputs are exactly the target's scene dependencies.
  const fillTargets = useMemo(
    () => (fillTarget && exactSceneTarget ? [exactSceneTarget] : NO_TARGETS),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the address key replaces the ephemeral object
    [fillTarget, exactSceneTargetKey],
  );
  const fillRevision = useSceneTargetRevision(
    doc,
    graph,
    fillTargets,
    fillTarget ? exactSceneTargetKey : '',
    'except-position',
  );
  const source = useMemo(() => {
    const ownerId =
      pageId && target && isPropertySourceTarget(target) && exactSceneTarget
        ? exactSceneTarget.kind === 'instance-layer'
          ? exactSceneTarget.instanceId
          : exactSceneTarget.nodeId
        : nodeId;
    return {
      subscribe(notify: () => void) {
        if (!nodeId || !target || !ownerId || !graph) return () => {};
        return graph.subscribeNode(ownerId, notify);
      },
      read(): ValueSource | undefined {
        if (!nodeId || !target) return undefined;
        if (pageId && exactSceneTarget && isPropertySourceTarget(target))
          return doc.valueSourceIndex.getSource({
            pageId,
            sceneTarget: exactSceneTarget,
            bindingTarget: target,
          });
        return graph?.getNode(nodeId)?.components.valueSources?.sources[
          targetKey
        ];
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- semantic address keys replace ephemeral objects
  }, [doc, exactSceneTargetKey, graph, nodeId, pageId, targetKey]);
  // The indexed source is owned by one node and stable across edits elsewhere.
  const field = useSyncExternalStore(
    source.subscribe,
    source.read,
    source.read,
  );
  return useMemo(() => {
    if (!fillTarget || !graph || !pageId || !exactSceneTarget || !target)
      return field;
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
    return field;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- semantic address keys replace ephemeral objects; the revision invalidates the resolved range
  }, [doc, exactSceneTargetKey, field, fillRevision, graph, pageId, targetKey]);
}
