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
 * One layer id this context regenerated. The scope matters: a layer id is only
 * unique within its family, so a reference rewrite must match on both.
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
   * Every regeneration so far, unordered; always empty in `variant` mode.
   * It accumulates, so read it after all clones sharing the context are built.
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
