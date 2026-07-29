import { hasComponent } from '../guards';
import type { NodeComponents } from '../types';
import { DEFAULT_COMPONENT_CONFIG } from './baseDefinition';
import type { ComponentConfig } from './types';

const DEFAULT = DEFAULT_COMPONENT_CONFIG;

export const COMPONENT_CONFIG: Record<keyof NodeComponents, ComponentConfig> = {
  // ── Data carriers (no behavior — all share the default reference) ──
  transform: DEFAULT, appearance: DEFAULT, fills: DEFAULT, strokes: DEFAULT,
  effects: DEFAULT, cornerRadius: DEFAULT, cornerSmoothing: DEFAULT,
  children: DEFAULT, text: DEFAULT, image: DEFAULT, points: DEFAULT,
  arrowheads: DEFAULT, path: DEFAULT, radialShape: DEFAULT, exportSettings: DEFAULT, layoutChild: DEFAULT,
  constraints: DEFAULT, layoutGrids: DEFAULT,
  componentPropertyDefs: DEFAULT, componentPropertyRefs: DEFAULT, componentProperties: DEFAULT,
  valueSources: DEFAULT, variableModeOverrides: DEFAULT,

  // ── Behavioral markers ──
  // Variant marker: must live inside a componentSet, UNLESS this node IS a
  // componentSet (which carries both markers — `component` + `componentSet`).
  // Variants are hover-selected as a whole regardless of children, so we
  // force `'body'` here; the componentSet-root case is carved out by
  // `componentSet.suppressesHoverOverride` so the root falls back to frame's
  // own `'body-when-empty'`.
  component: {
    ...DEFAULT,
    hoverBehaviorOverride: 'body',
    validate: ({ parent, child }) => {
      if (!hasComponent(child, 'component')) return false;       // gate: only variants are constrained
      if (hasComponent(child, 'componentSet')) return false;     // self is a componentSet → OK
      if (!hasComponent(parent, 'componentSet')) return true;    // parent lacks componentSet → block
      return false;
    },
  },
  // Accepts only nodes that are ALREADY its variants (parentId === own id).
  // Prevents external drops; existing variants pass through.
  // Hover: suppress the variant force-body override above so the
  // componentSet root falls through to frame's `'body-when-empty'` rule.
  componentSet: {
    ...DEFAULT,
    inertContainer: true,
    // A componentSet auto-resizes to fit its variant children — the
    // component-anchored twin of `ParentingConfig.autoFitsToChildren`. The
    // marker rides on a frame-typed node, so the flag can't live on the node
    // type; `isAutoFittingContainer(node)` unifies both surfaces.
    autoFitsToChildren: true,
    // Inset (world-units) the set leaves around its variants' union when it
    // auto-fits — replaces the renderer's former
    // `hasComponent(node,'componentSet') ? COMPONENT_SET_PADDING : 0` hardcode.
    // Mirrors the renderer's `COMPONENT_SET_PADDING` (also used by the dashed
    // border trait); the two must stay in sync across the engine/renderer split.
    autoFitPadding: 20,
    suppressesHoverOverride: true,
    validate: ({ parent, child }) => {
      if (hasComponent(parent, 'componentSet') && child.parentId !== parent.id) return true;
      return false;
    },
  },
  // Cycle prevention: a subtree containing instance(s) cannot enter
  // its source componentSet's tree.
  // Hover: instances render as a texture snapshot of the active variant,
  // so they're leaf-like for selection purposes — force `'body'`.
  instance: {
    ...DEFAULT,
    acceptsChildren: 'none',
    hoverBehaviorOverride: 'body',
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

/** Keys whose presence makes a node refit its bounds to its children's union
 *  (currently `componentSet`). ORed with the type-level
 *  `ParentingConfig.autoFitsToChildren` by `isAutoFittingContainer`. */
export const AUTO_FITTING_COMPONENTS: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].autoFitsToChildren);

/** Components whose presence on the parent fully blocks any children (read-only). */
export const PARENT_RESTRICTING_COMPONENTS: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].acceptsChildren === 'none');

/** Keys whose config carries a custom validator (relational/bilateral checks
 *  that the declarative fields can't express). Iterated by canAcceptChild. */
export const COMPONENTS_WITH_VALIDATORS: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].validate !== null);

/** Keys whose presence forces the node's effective hoverBehavior to a fixed
 *  value (e.g. `instance` → `'body'`). Consulted by `getHoverBehavior` after
 *  the suppress-check. */
export const COMPONENTS_WITH_HOVER_OVERRIDE: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].hoverBehaviorOverride !== null);

/** Keys whose presence suppresses any sibling component's
 *  `hoverBehaviorOverride` on the same node — the node-type config wins
 *  instead. Used so a componentSet root (which has `component` + `componentSet`
 *  flags) doesn't inherit the variant force-body override. */
export const COMPONENTS_SUPPRESSING_HOVER_OVERRIDE: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].suppressesHoverOverride);
