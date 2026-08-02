import { hasComponent } from '../guards';
import type { NodeComponents, NodeType } from '../types';
import { DEFAULT_COMPONENT_CONFIG } from './baseDefinition';
import type { ComponentConfig } from './types';

const DEFAULT = DEFAULT_COMPONENT_CONFIG;

/** Every type that participates in the layout/selection model — i.e. all but
 *  `slice`, which is a root-only export marker with no paint, no flow
 *  participation and no children. */
const LAID_OUT_TYPES: NodeType[] = [
  'frame',
  'group',
  'rect',
  'ellipse',
  'polygon',
  'star',
  'text',
  'line',
  'arrow',
  'image',
  'path',
  'section',
];

/** Types that own a paintable box (see `ParentingConfig.boxless`). */
const BOX_PAINT_TYPES: NodeType[] = [
  'frame',
  'rect',
  'ellipse',
  'polygon',
  'star',
  'text',
  'image',
  'path',
  'section',
];

/** Types whose box has authorable corners. */
const ROUNDED_BOX_TYPES: NodeType[] = [
  'frame',
  'rect',
  'polygon',
  'star',
  'image',
];

/** Frame is the only type the component system materializes onto — a variant,
 *  a set and an instance are all frame-typed nodes carrying a marker. */
const COMPONENT_HOST_TYPES: NodeType[] = ['frame'];

/** Declarative per-component node-type support. Only components whose meaning
 *  is tied to a shape's own model are restricted; `transform`, `appearance`,
 *  `effects`, `exportSettings`, `componentPropertyRefs` and the variable
 *  components apply to any type and stay `null` (see the DEFAULT entries). */
const ALLOWED_NODE_TYPES: Partial<Record<keyof NodeComponents, NodeType[]>> = {
  fills: BOX_PAINT_TYPES,
  strokes: [...BOX_PAINT_TYPES, 'line', 'arrow'],
  cornerRadius: ROUNDED_BOX_TYPES,
  cornerSmoothing: ROUNDED_BOX_TYPES,
  effects: LAID_OUT_TYPES,
  children: ['frame', 'group', 'section'],
  layoutChild: LAID_OUT_TYPES,
  constraints: LAID_OUT_TYPES,
  layoutGrids: ['frame'],
  text: ['text'],
  points: ['line', 'arrow'],
  arrowheads: ['line', 'arrow'],
  image: ['image'],
  path: ['path'],
  radialShape: ['polygon', 'star'],
  component: COMPONENT_HOST_TYPES,
  componentSet: COMPONENT_HOST_TYPES,
  instance: COMPONENT_HOST_TYPES,
  componentPropertyDefs: COMPONENT_HOST_TYPES,
  componentProperties: COMPONENT_HOST_TYPES,
};

/** Data carrier whose only non-default field is its node-type support. */
function carrier(key: keyof NodeComponents): ComponentConfig {
  return { ...DEFAULT, allowedNodeTypes: ALLOWED_NODE_TYPES[key] ?? null };
}

export const COMPONENT_CONFIG: Record<keyof NodeComponents, ComponentConfig> = {
  // ── Data carriers (no behavior beyond node-type support) ──
  transform: DEFAULT,
  appearance: DEFAULT,
  fills: carrier('fills'),
  strokes: carrier('strokes'),
  effects: carrier('effects'),
  cornerRadius: carrier('cornerRadius'),
  cornerSmoothing: carrier('cornerSmoothing'),
  children: carrier('children'),
  text: carrier('text'),
  image: carrier('image'),
  points: carrier('points'),
  arrowheads: carrier('arrowheads'),
  path: carrier('path'),
  radialShape: carrier('radialShape'),
  exportSettings: DEFAULT,
  layoutChild: carrier('layoutChild'),
  constraints: carrier('constraints'),
  layoutGrids: carrier('layoutGrids'),
  componentPropertyDefs: carrier('componentPropertyDefs'),
  componentPropertyRefs: DEFAULT,
  componentProperties: carrier('componentProperties'),
  valueSources: DEFAULT,
  variableModeOverrides: DEFAULT,

  // ── Behavioral markers ──
  // Variant marker: must live inside a componentSet, UNLESS this node IS a
  // componentSet (which carries both markers — `component` + `componentSet`).
  // Variants are hover-selected as a whole regardless of children, so we
  // force `'body'` here; the componentSet-root case is carved out by
  // `componentSet.suppressesHoverOverride` so the root falls back to frame's
  // own `'body-when-empty'`.
  component: {
    ...DEFAULT,
    allowedNodeTypes: COMPONENT_HOST_TYPES,
    hoverBehaviorOverride: 'body',
    validate: ({ parent, child }) => {
      if (!hasComponent(child, 'component')) return false; // gate: only variants are constrained
      if (hasComponent(child, 'componentSet')) return false; // self is a componentSet → OK
      if (!hasComponent(parent, 'componentSet')) return true; // parent lacks componentSet → block
      return false;
    },
  },
  // Accepts only nodes that are ALREADY its variants (parentId === own id).
  // Prevents external drops; existing variants pass through.
  // Hover: suppress the variant force-body override above so the
  // componentSet root falls through to frame's `'body-when-empty'` rule.
  componentSet: {
    ...DEFAULT,
    allowedNodeTypes: COMPONENT_HOST_TYPES,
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
      if (hasComponent(parent, 'componentSet') && child.parentId !== parent.id)
        return true;
      return false;
    },
  },
  // Cycle prevention: a subtree containing instance(s) cannot enter
  // its source componentSet's tree.
  // Hover: instances render as a texture snapshot of the active variant,
  // so they're leaf-like for selection purposes — force `'body'`.
  instance: {
    ...DEFAULT,
    allowedNodeTypes: COMPONENT_HOST_TYPES,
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
export const PARENT_RESTRICTING_COMPONENTS: ReadonlyArray<
  keyof NodeComponents
> = ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].acceptsChildren === 'none');

/** Keys whose config carries a custom validator (relational/bilateral checks
 *  that the declarative fields can't express). Iterated by canAcceptChild. */
export const COMPONENTS_WITH_VALIDATORS: ReadonlyArray<keyof NodeComponents> =
  ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].validate !== null);

/** Keys whose presence forces the node's effective hoverBehavior to a fixed
 *  value (e.g. `instance` → `'body'`). Consulted by `getHoverBehavior` after
 *  the suppress-check. */
export const COMPONENTS_WITH_HOVER_OVERRIDE: ReadonlyArray<
  keyof NodeComponents
> = ALL_KEYS.filter(
  (key) => COMPONENT_CONFIG[key].hoverBehaviorOverride !== null,
);

/** Keys whose presence suppresses any sibling component's
 *  `hoverBehaviorOverride` on the same node — the node-type config wins
 *  instead. Used so a componentSet root (which has `component` + `componentSet`
 *  flags) doesn't inherit the variant force-body override. */
export const COMPONENTS_SUPPRESSING_HOVER_OVERRIDE: ReadonlyArray<
  keyof NodeComponents
> = ALL_KEYS.filter((key) => COMPONENT_CONFIG[key].suppressesHoverOverride);
