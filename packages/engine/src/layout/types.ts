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

/** Cross axis alignment (like align-items) */
export type CrossAxisAlign = 'min' | 'center' | 'max';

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
   * space equally — the original behavior. Figma's public model is binary
   * (`layoutGrow` 0/1) and Penpot's plugin API exposes only a fill/auto enum, so
   * a numeric weight is a glaze/CSS superset both hosts map onto (their fill ⇒ 1).
   */
  primaryGrow?: number;
}
