import type { BaseNode, NodeComponents } from '../types';

// ── Per-node-type config ────────────────────────────────────────

export interface HitTestConfig {
  /** Interior is click-through and marquee-transparent — only the outline is
   *  a hit target. Slice is the canonical case. */
  outlineOnly: boolean;
}

export interface ParentingConfig {
  /** Type accepts children (data model + drop-target detection). */
  acceptsChildren: boolean;
  /** Type must live at the document root. */
  rootOnly: boolean;
}

export interface GeometryConfig {
  /** Primitive shape representation. `'none'` for marker-only types like slice. */
  primitive: 'rect' | 'ellipse' | 'polyline' | 'path' | 'none';
}

export interface AutoLayoutConfig {
  /** Participates in flex-style auto-layout flow when nested in a flow frame. */
  participates: boolean;
}

export interface CreationConfig {
  mode: 'drag' | 'point-to-point' | 'click';
}

export interface EditingConfig {
  textEditable: boolean;
}

export interface NodeTypeConfig {
  hitTest: HitTestConfig;
  parenting: ParentingConfig;
  geometry: GeometryConfig;
  autoLayout: AutoLayoutConfig;
  creation: CreationConfig;
  editing: EditingConfig;
}

// ── Per-component config ────────────────────────────────────────

export interface ParentRequirement {
  /** Parent must carry this component. */
  hasComponent: keyof NodeComponents;
  /** Exception: skip the requirement if SELF (the child) also has this component.
   *  Lets `component` marker require `componentSet` parent UNLESS the node
   *  itself is a componentSet (which has both markers). */
  skipIfSelfHas?: keyof NodeComponents;
}

export interface ValidatorContext {
  parent: BaseNode;
  child: BaseNode;
  getAncestors?: () => BaseNode[];
  getDescendants?: (id: string) => BaseNode[];
}

export type ValidatorFn = (ctx: ValidatorContext) => boolean;

export interface ComponentConfig {
  /** When this component is on a node, the node is "inert" — skipped by snap
   *  targeting, hit-testing bubbles through, drop-target detection excludes it. */
  inertContainer: boolean;
  /** What children the node accepts when this component is on it.
   *  - 'any':           no restriction (defer to other rules)
   *  - 'own-variants':  only nodes whose parentId already equals this node's id
   *  - 'none':          nothing accepted (read-only) */
  acceptsChildren: 'any' | 'own-variants' | 'none';
  /** Constraint enforced when this component is on the CHILD. */
  requiresParent: ParentRequirement | null;
  /** Custom validator for relational checks the declarative fields can't
   *  express (graph traversal, multi-component conditions). Fired during
   *  canAcceptChild — implementation decides scope by walking ancestors /
   *  descendants. Return true to block insertion. */
  validate: ValidatorFn | null;
}
