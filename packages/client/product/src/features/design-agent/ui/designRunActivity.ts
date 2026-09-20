import { unionBounds, type Bounds } from '@repo/engine/geometry';
import type { DesignRunViewStateV2 } from '../runtime/designRunReducer';
import { projectDesignRunSurface } from './designRunSurface';
import type { CheckpointActivityTargets } from '../checkpoints/checkpointActivityTargets';

/** Ancestors share their descendant target; draw each changed element once. */
export function latestChangedDesignElements(
  targets: CheckpointActivityTargets,
) {
  const elements = new Map<string, CheckpointActivityTargets[string]>();
  let latest = -1;
  for (const target of Object.values(targets)) {
    if (target.sequence < latest) continue;
    if (target.sequence > latest) {
      elements.clear();
      latest = target.sequence;
    }
    elements.set(target.nodeId, target);
  }
  return [...elements.values()];
}

export function designRunActivityMessage(
  view: DesignRunViewStateV2,
  disconnected: boolean,
): string {
  if (disconnected) return 'Reconnecting to the design…';
  if (view.activity.fresh && view.activity.progress)
    return view.activity.progress.message;
  return `${projectDesignRunSurface(view, 'UNKNOWN').stage}…`;
}

/** No invented cursor positions: only verified native region geometry. */
export function activeDesignRegions(
  view: DesignRunViewStateV2,
  regionBounds: Readonly<Record<string, Bounds>>,
  activityTargets: CheckpointActivityTargets = {},
) {
  if (
    !view.activity.fresh ||
    view.outcome ||
    view.authoritativeCommit ||
    view.pendingInteraction
  )
    return [];
  return (view.activity.progress?.workUnits ?? []).flatMap((unit) => {
    if (unit.status !== 'RUNNING' && unit.status !== 'WAITING') return [];
    const bounds = unionBounds(
      (unit.targetEntityIds ?? []).flatMap((id) =>
        regionBounds[id] ? [regionBounds[id]!] : [],
      ),
    );
    const target = (unit.targetEntityIds ?? [])
      .flatMap((id) => (activityTargets[id] ? [activityTargets[id]!] : []))
      .sort((a, b) => b.sequence - a.sequence)[0];
    return bounds
      ? [
          {
            workUnitId: unit.workUnitId,
            label: unit.label,
            bounds,
            ...(target ? { activityTarget: target } : {}),
          },
        ]
      : [];
  });
}
