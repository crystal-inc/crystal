import {
  canonicalizeFlexState,
  createRuntimeFlexState,
  resolveFlexLayout,
  MAX_FLEX_MAGNITUDE,
} from '@repo/engine/layout';
import {
  takePreparedFixedRootFlexSnapshot,
  type PreparedContainerWrap,
} from '@repo/engine/operations';
import type { BaseNode, TransformComponent } from '@repo/engine/nodes';
import { geometryValueEqual } from './readPlan';
import {
  markCurrentFlexFractionalTransform,
  type GeometryProjectionResult,
} from './types';
import type { NodeComponentOverride } from '../../core/PresenceProvider';
import { NO_STAGE_TIMINGS } from '../../core/frameTiming';
import { completeSettledFixedRoot } from './settledFixedRoot';

export interface PreparedFixedRootFlexProjection {
  readonly result: GeometryProjectionResult;
  readonly completeCommit: () => void;
  readonly release: () => void;
}

/**
 * A root wrap containing fixed flow leaves is already a fixed point after one
 * solve: reservations use (0, 0), fixed WH stay fixed, and Hug WH derive only
 * from those reservations, gap and padding. The other canonical stages have no
 * candidates. Unknown/exposed preparations and nonfinite results decline.
 */
export function projectPreparedFixedRootFlex(
  prepared: PreparedContainerWrap,
  container: BaseNode,
): PreparedFixedRootFlexProjection | undefined {
  const snapshot = takePreparedFixedRootFlexSnapshot(prepared, container);
  if (!snapshot) return undefined;
  const authored = createRuntimeFlexState(
    snapshot.container,
    snapshot.children,
    { surface: 'native-scene', revision: 'crystal-flex-1' },
    true,
  );
  if (!authored) return undefined;
  const canonical = canonicalizeFlexState(authored);
  if (canonical.diagnostics.length || canonical.truncatedDiagnosticCount)
    return undefined;
  const resolution = resolveFlexLayout(canonical.state);
  if (resolution.diagnostics.length) return undefined;
  for (const transform of [
    resolution.container,
    ...resolution.items.values(),
  ]) {
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      if (
        !Number.isFinite(transform[key]) ||
        Math.abs(transform[key]) > MAX_FLEX_MAGNITUDE
      )
        return undefined;
    }
  }
  const patches = new Map<string, NodeComponentOverride>();
  const append = (
    id: string,
    current: TransformComponent,
    position: Partial<TransformComponent>,
  ): void => {
    const desired = { ...current, ...position };
    if (!geometryValueEqual(current, desired))
      patches.set(
        id,
        markCurrentFlexFractionalTransform({ transform: desired }),
      );
  };
  append(
    container.id,
    snapshot.container.components.transform,
    resolution.container,
  );
  for (const child of snapshot.children) {
    const position = resolution.items.get(child.id);
    if (position) append(child.id, child.components.transform, position);
  }
  const completion = completeSettledFixedRoot(
    snapshot.completeCommit,
    snapshot.container.components.children!.flexLayout!,
    { ...snapshot.container.components.transform, ...resolution.container },
    snapshot.children,
    resolution.items,
  );
  return {
    result: {
      patches,
      passes: 1,
      diagnostics: [],
      stageDurations: NO_STAGE_TIMINGS,
    },
    completeCommit: completion.commit,
    release: completion.release,
  };
}
