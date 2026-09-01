import type { ComponentLayerId } from '../scene/componentIdentity';
import { generateComponentLayerId } from '../scene/componentIdentity';

/**
 * The semantic relationship between a clone and its component source.
 *
 * A variant is another concrete representation of the same logical layers.
 * An independent clone is a new component object and therefore receives new
 * logical identities, while preserving correspondence inside the cloned
 * component family.
 */
export type CloneMode = 'variant' | 'independent';

/** One component-family namespace. Layer ids are only unique within it. */
export type ComponentLayerIdentityScope = string;

/**
 * One logical layer identity this context REGENERATED, tagged with the
 * component family it was regenerated in.
 *
 * The scope is load-bearing rather than bookkeeping: a persisted layer id is
 * unique only inside its own family, so the same string can name two unrelated
 * layers in two families being copied together. Anything rewriting a reference
 * TO a layer has to answer "which family?" the same way this context did.
 */
export interface RegeneratedComponentLayerId {
  readonly scope: ComponentLayerIdentityScope;
  readonly sourceId: ComponentLayerId;
  readonly resultId: ComponentLayerId;
}

export interface CloneIdentityContext {
  readonly componentLayerId: (
    scope: ComponentLayerIdentityScope,
    sourceId: ComponentLayerId,
  ) => ComponentLayerId;
  /**
   * Every regeneration this context has performed so far, in no particular
   * order. Empty in `variant` mode, which preserves logical identity by
   * definition, and empty before the first clone.
   *
   * Read it AFTER the clones are built: a context accumulates as it is used,
   * which is exactly what lets one context span a whole forest of separately
   * cloned subtrees and still report one consistent identity map.
   */
  readonly regeneratedComponentLayerIds: () => readonly RegeneratedComponentLayerId[];
}

/** Create one identity context for one clone operation. */
export function createCloneIdentityContext(
  mode: CloneMode,
): CloneIdentityContext {
  const independentIdsByScope = new Map<
    ComponentLayerIdentityScope,
    Map<ComponentLayerId, ComponentLayerId>
  >();
  return {
    componentLayerId(scope, sourceId) {
      if (mode === 'variant') return sourceId;
      let independentIds = independentIdsByScope.get(scope);
      if (independentIds === undefined) {
        independentIds = new Map();
        independentIdsByScope.set(scope, independentIds);
      }
      const existing = independentIds.get(sourceId);
      if (existing !== undefined) return existing;
      const generated = generateComponentLayerId();
      independentIds.set(sourceId, generated);
      return generated;
    },
    regeneratedComponentLayerIds() {
      const regenerated: RegeneratedComponentLayerId[] = [];
      for (const [scope, ids] of independentIdsByScope) {
        for (const [sourceId, resultId] of ids) {
          regenerated.push({ scope, sourceId, resultId });
        }
      }
      return regenerated;
    },
  };
}
