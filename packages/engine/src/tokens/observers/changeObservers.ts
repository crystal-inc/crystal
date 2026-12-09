/**
 * The four simpler `TokenStore` observers — modes, collections, active modes,
 * and set statuses — plus the shared `changedTopLevelIds` scan. Each reconciles
 * its shadow (and, where relevant, the ownership index + resolution caches) and
 * emits one accumulated change through the facade's `bumpAndNotify`. Moved from
 * the facade unchanged; facade-state access routes through `internals`.
 */

import type * as Y from 'yjs';
import {
  rebuildTokenThemeGroupShadow,
  rebuildTokenThemeShadow,
} from '../shadow';
import type {
  TokenThemeGroupOwnershipChange,
  TokenThemeOwnershipChange,
} from '../NameOwnershipIndex';
import type { MutableActiveModeChange } from '../storeChanges';
import type { TokenStoreInternals } from '../tokenStoreInternals';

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
  internals: TokenStoreInternals,
  events: Y.YEvent<Y.AbstractType<unknown>>[],
): void {
  const changedIds = changedTopLevelIds(events, internals.yTokenThemes);
  const changes: TokenThemeOwnershipChange[] = [];
  for (const id of changedIds) {
    const previous = internals.getTokenThemeShadow().get(id);
    const yTokenTheme = internals.yTokenThemes.get(id);
    const tokenTheme = yTokenTheme
      ? rebuildTokenThemeShadow(yTokenTheme, id)
      : undefined;
    if (tokenTheme)
      internals.setTokenThemeShadow(
        internals.getTokenThemeShadow().withEntry(id, tokenTheme),
      );
    else
      internals.setTokenThemeShadow(
        internals.getTokenThemeShadow().without(id),
      );
    changes.push({
      id,
      ...(previous ? { previous } : {}),
      ...(tokenTheme ? { tokenTheme } : {}),
    });
  }
  internals.ownershipIndex.applyTokenThemeChanges(changes);
  internals.resolutionCache.invalidate();
  internals.bumpAndNotify({
    changedTokenThemeIds: changedIds,
    resolutionContextChanged: true,
    origins: events.map((event) => event.transaction.origin),
  });
}

export function onTokenThemeGroupsChanged(
  internals: TokenStoreInternals,
  events: Y.YEvent<Y.AbstractType<unknown>>[],
): void {
  const changedIds = changedTopLevelIds(events, internals.yTokenThemeGroups);
  const changes: TokenThemeGroupOwnershipChange[] = [];
  for (const id of changedIds) {
    const previous = internals.getTokenThemeGroupShadow().get(id);
    const yGroup = internals.yTokenThemeGroups.get(id);
    const tokenThemeGroup = yGroup
      ? rebuildTokenThemeGroupShadow(yGroup, id)
      : undefined;
    if (tokenThemeGroup)
      internals.setTokenThemeGroupShadow(
        internals.getTokenThemeGroupShadow().withEntry(id, tokenThemeGroup),
      );
    else
      internals.setTokenThemeGroupShadow(
        internals.getTokenThemeGroupShadow().without(id),
      );
    changes.push({
      id,
      ...(previous ? { previous } : {}),
      ...(tokenThemeGroup ? { tokenThemeGroup } : {}),
    });
  }
  internals.ownershipIndex.applyTokenThemeGroupChanges(changes);
  // Collections don't alter cascade — no cache invalidation (§5.1).
  internals.bumpAndNotify({
    changedTokenThemeGroupIds: changedIds,
    resolutionContextChanged: true,
    origins: events.map((event) => event.transaction.origin),
  });
}

export function onActiveTokenThemesChanged(
  internals: TokenStoreInternals,
  event: Y.YMapEvent<string>,
): void {
  const activeTokenThemeChanges: MutableActiveModeChange[] = [];
  for (const [themeGroupId, change] of event.changes.keys) {
    if (change.action === 'delete') {
      activeTokenThemeChanges.push({
        themeGroupId,
        hadPrevious: change.oldValue !== undefined,
        ...(change.oldValue === undefined
          ? {}
          : { previousTokenThemeId: change.oldValue }),
        hasCurrent: false,
      });
      internals.setActiveModesShadow(
        internals.getActiveTokenThemesShadow().without(themeGroupId),
      );
      continue;
    }
    const themeId = internals.yActiveTokenThemes.get(themeGroupId);
    if (themeId !== undefined) {
      activeTokenThemeChanges.push({
        themeGroupId,
        hadPrevious: change.oldValue !== undefined,
        ...(change.oldValue === undefined
          ? {}
          : { previousTokenThemeId: change.oldValue }),
        hasCurrent: true,
        themeId,
      });
      internals.setActiveModesShadow(
        internals.getActiveTokenThemesShadow().withEntry(themeGroupId, themeId),
      );
    }
  }
  internals.resolutionCache.invalidate();
  internals.bumpAndNotify({
    activeTokenThemeChanges,
    resolutionContextChanged: true,
    origins: [event.transaction.origin],
  });
}

export function onSetStatusesChanged(
  internals: TokenStoreInternals,
  event: Y.YMapEvent<string>,
): void {
  internals.resolutionCache.invalidate();
  internals.bumpAndNotify({
    changedSetStatusIds: event.changes.keys.keys(),
    resolutionContextChanged: true,
    origins: [event.transaction.origin],
  });
}
