/**
 * The four simpler `VariableStore` observers — modes, collections, active modes,
 * and set statuses — plus the shared `changedTopLevelIds` scan. Each reconciles
 * its shadow (and, where relevant, the ownership index + resolution caches) and
 * emits one accumulated change through the facade's `bumpAndNotify`. Moved from
 * the facade unchanged; facade-state access routes through `internals`.
 */

import type * as Y from 'yjs';
import { rebuildCollectionShadow, rebuildModeShadow } from '../shadow';
import type {
  CollectionOwnershipChange,
  ModeOwnershipChange,
} from '../NameOwnershipIndex';
import type { MutableActiveModeChange } from '../storeChanges';
import type { VariableStoreInternals } from '../variableStoreInternals';

function changedTopLevelIds(
  events: readonly Y.YEvent<Y.AbstractType<unknown>>[],
  root: Y.Map<Y.Map<unknown>>,
): Set<string> {
  const ids = new Set<string>();
  for (const event of events) {
    if (event.target === root) {
      for (const id of event.changes.keys.keys()) ids.add(id);
    } else if (event.path.length > 0) {
      ids.add(String(event.path[0]));
    }
  }
  return ids;
}

export function onModesChanged(
  internals: VariableStoreInternals,
  events: Y.YEvent<Y.AbstractType<unknown>>[],
): void {
  const changedIds = changedTopLevelIds(events, internals.yModes);
  const changes: ModeOwnershipChange[] = [];
  for (const id of changedIds) {
    const previous = internals.getModeShadow().get(id);
    const yMode = internals.yModes.get(id);
    const mode = yMode ? rebuildModeShadow(yMode, id) : undefined;
    if (mode) internals.setModeShadow(internals.getModeShadow().withEntry(id, mode));
    else internals.setModeShadow(internals.getModeShadow().without(id));
    changes.push({
      id,
      ...(previous ? { previous } : {}),
      ...(mode ? { mode } : {}),
    });
  }
  internals.ownershipIndex.applyModeChanges(changes);
  internals.resolutionCache.invalidate();
  internals.bumpAndNotify({
    changedModeIds: changedIds,
    resolutionContextChanged: true,
    origins: events.map((event) => event.transaction.origin),
  });
}

export function onCollectionsChanged(
  internals: VariableStoreInternals,
  events: Y.YEvent<Y.AbstractType<unknown>>[],
): void {
  const changedIds = changedTopLevelIds(events, internals.yCollections);
  const changes: CollectionOwnershipChange[] = [];
  for (const id of changedIds) {
    const previous = internals.getCollectionShadow().get(id);
    const yCollection = internals.yCollections.get(id);
    const collection = yCollection ? rebuildCollectionShadow(yCollection, id) : undefined;
    if (collection)
      internals.setCollectionShadow(internals.getCollectionShadow().withEntry(id, collection));
    else internals.setCollectionShadow(internals.getCollectionShadow().without(id));
    changes.push({
      id,
      ...(previous ? { previous } : {}),
      ...(collection ? { collection } : {}),
    });
  }
  internals.ownershipIndex.applyCollectionChanges(changes);
  // Collections don't alter cascade — no cache invalidation (§5.1).
  internals.bumpAndNotify({
    changedCollectionIds: changedIds,
    resolutionContextChanged: true,
    origins: events.map((event) => event.transaction.origin),
  });
}

export function onActiveModesChanged(
  internals: VariableStoreInternals,
  event: Y.YMapEvent<string>,
): void {
  const activeModeChanges: MutableActiveModeChange[] = [];
  for (const [collectionId, change] of event.changes.keys) {
    if (change.action === 'delete') {
      activeModeChanges.push({
        collectionId,
        hadPrevious: change.oldValue !== undefined,
        ...(change.oldValue === undefined ? {} : { previousModeId: change.oldValue }),
        hasCurrent: false,
      });
      internals.setActiveModesShadow(internals.getActiveModesShadow().without(collectionId));
      continue;
    }
    const modeId = internals.yActiveModes.get(collectionId);
    if (modeId !== undefined) {
      activeModeChanges.push({
        collectionId,
        hadPrevious: change.oldValue !== undefined,
        ...(change.oldValue === undefined ? {} : { previousModeId: change.oldValue }),
        hasCurrent: true,
        modeId,
      });
      internals.setActiveModesShadow(
        internals.getActiveModesShadow().withEntry(collectionId, modeId),
      );
    }
  }
  internals.resolutionCache.invalidate();
  internals.bumpAndNotify({
    activeModeChanges,
    resolutionContextChanged: true,
    origins: [event.transaction.origin],
  });
}

export function onSetStatusesChanged(
  internals: VariableStoreInternals,
  event: Y.YMapEvent<string>,
): void {
  internals.resolutionCache.invalidate();
  internals.bumpAndNotify({
    changedSetStatusIds: event.changes.keys.keys(),
    resolutionContextChanged: true,
    origins: [event.transaction.origin],
  });
}
