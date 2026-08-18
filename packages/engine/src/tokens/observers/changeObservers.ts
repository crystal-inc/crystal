/**
 * The four simpler `TokenStore` observers — modes, collections, active modes,
 * and set statuses — plus the shared `changedTopLevelIds` scan. Each reconciles
 * its shadow (and, where relevant, the ownership index + resolution caches) and
 * emits one accumulated change through the facade's `bumpAndNotify`. Moved from
 * the facade unchanged; facade-state access routes through `internals`.
 */

import type * as Y from 'yjs';
import { rebuildThemeGroupShadow, rebuildThemeShadow } from '../shadow';
import type {
  ThemeGroupOwnershipChange,
  ThemeOwnershipChange,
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
  const changedIds = changedTopLevelIds(events, internals.yThemes);
  const changes: ThemeOwnershipChange[] = [];
  for (const id of changedIds) {
    const previous = internals.getThemeShadow().get(id);
    const yTheme = internals.yThemes.get(id);
    const theme = yTheme ? rebuildThemeShadow(yTheme, id) : undefined;
    if (theme) internals.setThemeShadow(internals.getThemeShadow().withEntry(id, theme));
    else internals.setThemeShadow(internals.getThemeShadow().without(id));
    changes.push({
      id,
      ...(previous ? { previous } : {}),
      ...(theme ? { theme } : {}),
    });
  }
  internals.ownershipIndex.applyThemeChanges(changes);
  internals.resolutionCache.invalidate();
  internals.bumpAndNotify({
    changedThemeIds: changedIds,
    resolutionContextChanged: true,
    origins: events.map((event) => event.transaction.origin),
  });
}

export function onThemeGroupsChanged(
  internals: TokenStoreInternals,
  events: Y.YEvent<Y.AbstractType<unknown>>[],
): void {
  const changedIds = changedTopLevelIds(events, internals.yThemeGroups);
  const changes: ThemeGroupOwnershipChange[] = [];
  for (const id of changedIds) {
    const previous = internals.getThemeGroupShadow().get(id);
    const yGroup = internals.yThemeGroups.get(id);
    const themeGroup = yGroup ? rebuildThemeGroupShadow(yGroup, id) : undefined;
    if (themeGroup)
      internals.setThemeGroupShadow(internals.getThemeGroupShadow().withEntry(id, themeGroup));
    else internals.setThemeGroupShadow(internals.getThemeGroupShadow().without(id));
    changes.push({
      id,
      ...(previous ? { previous } : {}),
      ...(themeGroup ? { themeGroup } : {}),
    });
  }
  internals.ownershipIndex.applyThemeGroupChanges(changes);
  // Collections don't alter cascade — no cache invalidation (§5.1).
  internals.bumpAndNotify({
    changedThemeGroupIds: changedIds,
    resolutionContextChanged: true,
    origins: events.map((event) => event.transaction.origin),
  });
}

export function onActiveThemesChanged(
  internals: TokenStoreInternals,
  event: Y.YMapEvent<string>,
): void {
  const activeThemeChanges: MutableActiveModeChange[] = [];
  for (const [themeGroupId, change] of event.changes.keys) {
    if (change.action === 'delete') {
      activeThemeChanges.push({
        themeGroupId,
        hadPrevious: change.oldValue !== undefined,
        ...(change.oldValue === undefined ? {} : { previousThemeId: change.oldValue }),
        hasCurrent: false,
      });
      internals.setActiveModesShadow(internals.getActiveThemesShadow().without(themeGroupId));
      continue;
    }
    const themeId = internals.yActiveThemes.get(themeGroupId);
    if (themeId !== undefined) {
      activeThemeChanges.push({
        themeGroupId,
        hadPrevious: change.oldValue !== undefined,
        ...(change.oldValue === undefined ? {} : { previousThemeId: change.oldValue }),
        hasCurrent: true,
        themeId,
      });
      internals.setActiveModesShadow(
        internals.getActiveThemesShadow().withEntry(themeGroupId, themeId),
      );
    }
  }
  internals.resolutionCache.invalidate();
  internals.bumpAndNotify({
    activeThemeChanges,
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
