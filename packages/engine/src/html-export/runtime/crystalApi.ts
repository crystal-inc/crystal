import type { TwinBehaviorEntry } from '../twin/types';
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
 * `window.crystal`, whose requests carry '' as their entry. `params` is the
 * calling entry's own typed param values, and `refs` its structural targets.
 * Both are frozen copies, empty without a caller, isolated from other entries.
 */
export function createCrystalApi(context: {
  index: () => BodyIndex;
  host: BehaviorHostAdapter;
  nodeOf: (entryId: string) => string;
  caller?: EntryBinding;
  params?: TwinBehaviorEntry['params'];
  nodeRefs?: TwinBehaviorEntry['nodeRefs'];
  setVariant?: (
    instanceId: string,
    variantId: string,
    caller?: EntryBinding,
  ) => boolean;
}): CrystalApi {
  const { host, nodeOf, caller } = context;
  // Handed to authored code: frozen so one run cannot rewrite what the
  // next run of the same entry reads.
  const params = Object.freeze({ ...(caller ? context.params : undefined) });
  const refs = Object.freeze({ ...(caller ? context.nodeRefs : undefined) });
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
    setVariant: (instanceId, variantId) =>
      context.setVariant?.(instanceId, variantId, caller) ?? false,
    navigate: (frameId) =>
      host.navigate(String(frameId), caller?.entryId ?? ''),
    back: () => host.back(),
    params,
    refs,
    report: (entryId, message) => report(String(entryId), String(message)),
  };
}
