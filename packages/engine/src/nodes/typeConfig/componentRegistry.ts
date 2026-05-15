import { hasComponent } from '../guards';
import type { NodeComponents } from '../types';
import { DEFAULT_COMPONENT_CONFIG } from './defaults';
import type { ComponentConfig } from './types';

const DEFAULT = DEFAULT_COMPONENT_CONFIG;

export const COMPONENT_CONFIG: Record<keyof NodeComponents, ComponentConfig> = {
  // ── Data carriers (no behavior — all share the default reference) ──
  transform: DEFAULT, appearance: DEFAULT, fills: DEFAULT, strokes: DEFAULT,
  effects: DEFAULT, cornerRadius: DEFAULT, cornerSmoothing: DEFAULT,
  children: DEFAULT, text: DEFAULT, image: DEFAULT, points: DEFAULT,
  arrowheads: DEFAULT, path: DEFAULT, layoutChild: DEFAULT,
  variableBindings: DEFAULT, variableModeOverrides: DEFAULT,

  // ── Behavioral markers ──
  // Variant marker: must live inside a componentSet, UNLESS this node IS a
  // componentSet (which carries both markers — `component` + `componentSet`).
  component: {
    ...DEFAULT,
    validate: ({ parent, child }) => {
      if (!hasComponent(child, 'component')) return false;       // gate: only variants are constrained
      if (hasComponent(child, 'componentSet')) return false;     // self is a componentSet → OK
      if (!hasComponent(parent, 'componentSet')) return true;    // parent lacks componentSet → block
      return false;
    },
  },
  // Accepts only nodes that are ALREADY its variants (parentId === own id).
  // Prevents external drops; existing variants pass through.
  componentSet: {
    ...DEFAULT,
    inertContainer: true,
    validate: ({ parent, child }) => {
      if (hasComponent(parent, 'componentSet') && child.parentId !== parent.id) return true;
      return false;
    },
  },
  // Cycle prevention: a subtree containing instance(s) cannot enter
  // its source componentSet's tree.
  instance: {
    ...DEFAULT,
    acceptsChildren: 'none',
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
  },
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
