import type { BaseNode } from '../types';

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
  /** Coarse policy for children when this component is on the parent:
   *  - 'any':  no blanket restriction (specific rules may still apply via validate)
   *  - 'none': read-only — no children accepted at all */
  acceptsChildren: 'any' | 'none';
  /** Custom validator for canAcceptChild rules this component imposes.
   *  Return true to block insertion. */
  validate: ValidatorFn | null;
}
