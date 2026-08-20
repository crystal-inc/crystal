export type LayoutMode = 'horizontal' | 'vertical';

/** Primary axis alignment (like CSS `justify-content`).
 *  `min`/`center`/`max` pack the children; `space-*` distribute the free space
 *  (the full CSS flexbox superset). */
export type PrimaryAxisAlign =
  | 'min'
  | 'center'
  | 'max'
  | 'space-between'
  | 'space-around'
  | 'space-evenly';

/** Cross axis alignment (like align-items).
 *  `baseline` lines children up on their first text baseline — valid ONLY in a
 *  HORIZONTAL row (the same gating the mainstream design-tool auto-layout model
 *  applies to a baseline counter-align). A non-text child (or one whose text
 *  layout isn't measured yet) falls back to bottom-align. Plain CSS flex
 *  `align-items` has no `baseline` in the Penpot host, so crystal diverges upward
 *  here (a Penpot export degrades that value to `end`/`center`). */
export type CrossAxisAlign = 'min' | 'center' | 'max' | 'baseline';

/**
 * Per-child cross-axis override (like CSS `align-self`). `undefined` on a child
 * means "inherit the parent's `crossAxisAlign`" — the `auto` of both hosts.
 *
 * Deliberately NARROWER than `CrossAxisAlign`:
 *   - no `stretch`: stretching is already `sizingAlongCross: 'fill'`, and a
 *     second spelling of the same thing would let two fields disagree;
 *   - no `baseline`: opting a single child INTO a shared baseline needs the
 *     parent to define that baseline, so it is a parent-level mode. A child may
 *     still opt OUT of a baseline row by choosing any value here.
 */
export type CrossAxisAlignSelf = 'min' | 'center' | 'max';

/** Per-axis sizing mode */
export type SizingMode = 'fixed' | 'hug' | 'fill';

/** Container axis sizing mode — how the auto-layout frame itself sizes */
export type ContainerSizingMode = 'fixed' | 'hug';

/** Layout config on a frame's ChildrenComponent */
export interface LayoutConfig {
  mode: LayoutMode;
  primaryAxisAlign: PrimaryAxisAlign;
  crossAxisAlign: CrossAxisAlign;
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  gap: number;
  /** When true, first child in layer list renders on top (z-order) */
  itemReverseZIndex: boolean;
  /**
   * Container sizing along X. 'hug' resizes frame to fit children + padding;
   * 'fixed' keeps the user-set width.
   */
  widthSizing: ContainerSizingMode;
  /** Container sizing along Y. See widthSizing. */
  heightSizing: ContainerSizingMode;
  /**
   * Break the flow onto multiple lines when it exceeds the primary extent (CSS
   * `flex-wrap`). Absent ⇒ `false`, the single-overflowing-line behaviour.
   *
   * Wrapping needs something to wrap AGAINST, so it only takes effect when the
   * primary axis is constrained. A hug-primary container resolves to one line.
   *
   * Lines pack from the cross start and are separated by `gap`. There is no
   * cross-axis content distribution (CSS `align-content`) because the §10.5 V1
   * capability profile does not express one — see the C5 note in the F0 plan map.
   */
  wrap?: boolean;
}

/** Per-child layout properties stored on each child node */
export interface LayoutChildConfig {
  /** Sizing along parent's primary axis */
  sizingAlongPrimary: SizingMode;
  /** Sizing along parent's cross axis */
  sizingAlongCross: SizingMode;
  /** When true, child is removed from auto-layout flow (position: absolute) */
  isAbsolute: boolean;
  /**
   * Flex-grow weight among `fill` siblings on the primary axis (like CSS
   * `flex-grow`). Only meaningful when `sizingAlongPrimary === 'fill'`: the free
   * space is split in proportion to each fill child's weight. Defaults to `1`
   * (undefined ⇒ 1), so a set of fill children with no explicit weight share the
   * space equally — the original behavior. The mainstream tool's public model
   * is binary (`layoutGrow` 0/1) and Penpot's plugin API exposes only a fill/auto enum, so
   * a numeric weight is a crystal/CSS superset both hosts map onto (their fill ⇒ 1).
   */
  primaryGrow?: number;
  /**
   * Cross-axis alignment for THIS child, overriding the parent's
   * `crossAxisAlign`. Absent ⇒ inherit. Both hosts expose the same override
   * (`layoutAlign` / `align-self`), and §10.5 requires it for the V1 capability
   * profile: without it an ordinary card row cannot bottom-pin one item.
   */
  alignSelf?: CrossAxisAlignSelf;
  /**
   * Per-child ABSOLUTE min/max clamps on the child's width/height (NOT
   * primary/cross — they follow the physical axis, mirroring both hosts'
   * `minWidth`/`maxWidth`/`minHeight`/`maxHeight` flex-child fields, each
   * `number | null` and mapped 1:1). `computeLayout` maps
   * them onto the primary/cross axes by the parent's mode and resolves fill
   * children through an iterative freeze-redistribute solver: a FILL child that
   * hits a clamp freezes at the clamped size and its slack redistributes among
   * the still-flexible siblings. Fixed/hug children clamp directly. `undefined`
   * ⇒ no clamp on that side (both hosts' `null`).
   */
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
}
