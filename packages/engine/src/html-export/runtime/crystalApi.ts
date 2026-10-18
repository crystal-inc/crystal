import { instanceScopeOf, type BodyIndex } from './bodyIndex';
import type { EntryBinding } from './entryScope';
import {
  MAX_DIAGNOSTIC_MESSAGE_LENGTH,
  type BehaviorHostAdapter,
  type CrystalApi,
} from './types';

/**
 * The `crystal` facade. Each binding gets its own, created once and handed to
 * its entry, so a call made later — from a timer, a handler or a cleanup —
 * still names the entry that made it. Without a caller it is the unbound
 * `window.crystal`, whose requests carry '' as their entry.
 */
export function createCrystalApi(context: {
  index: () => BodyIndex;
  host: BehaviorHostAdapter;
  nodeOf: (entryId: string) => string;
  caller?: EntryBinding;
}): CrystalApi {
  const { host, nodeOf, caller } = context;
  const report = (entryId: string, message: string) =>
    host.report({
      entryId,
      nodeId: entryId === '' ? '' : nodeOf(entryId),
      message:
        message.length > MAX_DIAGNOSTIC_MESSAGE_LENGTH
          ? message.slice(0, MAX_DIAGNOSTIC_MESSAGE_LENGTH)
          : message,
    });
  return {
    el(id) {
      const index = context.index();
      const bodies = index.bodies(id);
      const scope = caller
        ? instanceScopeOf(index.keyOf(caller.element))
        : null;
      const found =
        (scope !== null &&
          bodies.find(
            (body) => instanceScopeOf(index.keyOf(body)) === scope,
          )) ||
        bodies[0] ||
        null;
      if (!found)
        report(
          caller?.entryId ?? '',
          `crystal.el(${JSON.stringify(String(id))}) found no element`,
        );
      return found;
    },
    els: (id) => [...context.index().bodies(id)],
    navigate: (frameId) =>
      host.navigate(String(frameId), caller?.entryId ?? ''),
    back: () => host.back(),
    report: (entryId, message) => report(String(entryId), String(message)),
  };
}
