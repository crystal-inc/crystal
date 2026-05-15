import { deepClone } from '../../utils/clone';
import { deepAssign, type DeepPartial } from '../../utils/merge';
import { hasComponent } from '../guards';
import type { NodeComponents } from '../types';
import { DEFAULT_COMPONENT_CONFIG } from './defaults';
import type { ComponentConfig } from './types';

export function defineComponent(overrides: DeepPartial<ComponentConfig> = {}): ComponentConfig {
  const base = deepClone(DEFAULT_COMPONENT_CONFIG) as ComponentConfig;
  return deepAssign(base, overrides);
}

export const COMPONENT_CONFIG: Record<keyof NodeComponents, ComponentConfig> = {
  // ── Data carriers (no behavior — all defaults) ──
  transform:             defineComponent({}),
  appearance:            defineComponent({}),
  fills:                 defineComponent({}),
  strokes:               defineComponent({}),
  effects:               defineComponent({}),
  cornerRadius:          defineComponent({}),
  cornerSmoothing:       defineComponent({}),
  children:              defineComponent({}),
  text:                  defineComponent({}),
  image:                 defineComponent({}),
  points:                defineComponent({}),
  arrowheads:            defineComponent({}),
  path:                  defineComponent({}),
  layoutChild:           defineComponent({}),
  variableBindings:      defineComponent({}),
  variableModeOverrides: defineComponent({}),

  // ── Behavioral markers ──
  component: defineComponent({
    // Variant marker: must live inside a componentSet, UNLESS this node IS a
    // componentSet (which carries both markers — `component` + `componentSet`).
    validate: ({ parent, child }) => {
      if (!hasComponent(child, 'component')) return false;       // gate: only variants are constrained
      if (hasComponent(child, 'componentSet')) return false;     // self is a componentSet → OK
      if (!hasComponent(parent, 'componentSet')) return true;    // parent lacks componentSet → block
      return false;
    },
  }),
  componentSet: defineComponent({
    inertContainer: true,
    // Accepts only nodes that are ALREADY its variants (parentId === own id).
    // Prevents external drops; existing variants pass through.
    validate: ({ parent, child }) => {
      if (hasComponent(parent, 'componentSet') && child.parentId !== parent.id) return true;
      return false;
    },
  }),
  instance: defineComponent({
    acceptsChildren: 'none',
    // Cycle prevention: a subtree containing instance(s) cannot enter
    // its source componentSet's tree.
    validate: ({ parent, child, getAncestors, getDescendants }) => {
      const referencedSetIds = new Set<string>();
      if (hasComponent(child, 'instance')) {
        referencedSetIds.add(child.components.instance.mainComponentId);
      }
      if (getDescendants) {
        for (const desc of getDescendants(child.id)) {
          if (hasComponent(desc, 'instance')) {
            referencedSetIds.add(desc.components.instance.mainComponentId);
          }
        }
      }
      if (referencedSetIds.size === 0) return false;
      if (referencedSetIds.has(parent.id)) return true;
      const ancestors = getAncestors?.();
      if (ancestors) {
        for (const ancestor of ancestors) {
          if (referencedSetIds.has(ancestor.id)) return true;
        }
      }
      return false;
    },
  }),
};

const ALL_KEYS = Object.keys(COMPONENT_CONFIG) as (keyof NodeComponents)[];

/** Keys that make a node inert (snap, hit-test, drop-target skip). */
export const INERT_COMPONENTS: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].inertContainer);

/** Components whose presence on the parent fully blocks any children (read-only). */
export const PARENT_RESTRICTING_COMPONENTS: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].acceptsChildren === 'none');

/** Keys whose config carries a custom validator (relational/bilateral checks
 *  that the declarative fields can't express). Iterated by canAcceptChild. */
export const COMPONENTS_WITH_VALIDATORS: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].validate !== null);
