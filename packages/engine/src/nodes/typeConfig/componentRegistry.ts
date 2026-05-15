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
    // Variant marker: must live inside a ComponentSet, unless this node IS
    // a componentSet (which carries both markers — `component` + `componentSet`).
    validate: ({ parent, child }) => {
      if (hasComponent(child, 'componentSet')) return false;     // exception: self is a componentSet
      if (!hasComponent(parent, 'componentSet')) return true;     // block: parent lacks componentSet
      return false;
    },
  }),
  componentSet: defineComponent({
    inertContainer: true,
    acceptsChildren: 'own-variants',
  }),
  instance: defineComponent({
    acceptsChildren: 'none',
    validate: ({ parent, child, getAncestors, getDescendants }) => {
      // Cycle prevention: a subtree containing an instance cannot be inserted
      // inside that instance's source ComponentSet tree.

      // Collect all ComponentSet IDs referenced by instances in child + descendants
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

      // Check if parent or any ancestor is a referenced ComponentSet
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

/** Keys whose entries restrict what children the parent accepts. */
export const PARENT_RESTRICTING_COMPONENTS: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].acceptsChildren !== 'any');

/** Keys that make a node inert (snap, hit-test, drop-target skip). */
export const INERT_COMPONENTS: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].inertContainer);

/** Keys whose config carries a custom validator (relational/bilateral checks
 *  that the declarative fields can't express). Iterated by canAcceptChild. */
export const COMPONENTS_WITH_VALIDATORS: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].validate !== null);
