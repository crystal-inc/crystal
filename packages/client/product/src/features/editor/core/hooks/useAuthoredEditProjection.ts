import { useMemo, useSyncExternalStore } from 'react';
import { WorldTransformCache } from '@repo/engine/geometry';
import type { ResolvedSceneTarget, SceneGraphLike } from '@repo/engine/scene';
import {
  createEffectiveTransformFrame,
  getActiveAuthoredEditProjection,
  projectAuthoredEditNode,
  subscribeActiveAuthoredEditProjection,
} from '@repo/renderer';
import { useWorkspacePresence } from '../workspace/collaboration/useWorkspacePresence';

export function useActiveAuthoredEditProjection() {
  const presence = useWorkspacePresence();
  return useSyncExternalStore(
    (notify) => subscribeActiveAuthoredEditProjection(presence, notify),
    () => getActiveAuthoredEditProjection(presence),
    () => null,
  );
}
export function useIsAuthoredCreationActive(): boolean {
  const presence = useWorkspacePresence();
  return useSyncExternalStore(
    (notify) => subscribeActiveAuthoredEditProjection(presence, notify),
    () => getActiveAuthoredEditProjection(presence)?.kind === 'creation',
    () => false,
  );
}

/** Decode authored transport canonically, then retain unowned effective fields. */
export function useAuthoredEditProjection(
  graph: SceneGraphLike | null,
  canonicalTargets: readonly ResolvedSceneTarget[],
): readonly ResolvedSceneTarget[] {
  const authoredEdit = useActiveAuthoredEditProjection();
  const worldTransformCache = useMemo(() => new WorldTransformCache(), []);

  return useMemo(() => {
    if (!graph || !authoredEdit) return canonicalTargets;
    const frame = createEffectiveTransformFrame(authoredEdit);
    return canonicalTargets.map((resolved) => {
      if (resolved.target.kind !== 'node') return resolved;
      let node = projectAuthoredEditNode(
        graph,
        worldTransformCache,
        resolved.node,
        authoredEdit,
        frame,
      );
      const patch = authoredEdit.overrides.get(resolved.node.id)?.transform;
      if (patch) {
        const decoded = node.components.transform;
        const transform = { ...resolved.node.components.transform };
        if (authoredEdit.kind === 'drag') {
          // World X/Y are coupled by the inverse parent affine. Either world
          // coordinate can change both local coordinates; sizes remain inert.
          transform.x = decoded.x;
          transform.y = decoded.y;
        } else {
          // Local and hybrid box transports own only their supplied fields.
          // The decoder above still reads canonical geometry and parent offsets.
          for (const field of [
            'x',
            'y',
            'width',
            'height',
            'rotation',
          ] as const) {
            if (patch[field] !== undefined) transform[field] = decoded[field];
          }
          if (patch.skew !== undefined) transform.skew = decoded.skew;
          if (patch.flipHorizontal !== undefined)
            transform.flipHorizontal = decoded.flipHorizontal;
        }
        node = { ...node, components: { ...node.components, transform } };
      }
      return node === resolved.node ? resolved : { ...resolved, node };
    });
  }, [authoredEdit, canonicalTargets, graph, worldTransformCache]);
}
