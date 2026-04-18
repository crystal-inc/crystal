export type LayoutMode = 'horizontal' | 'vertical';

/** Primary axis alignment (like justify-content) */
export type PrimaryAxisAlign = 'min' | 'center' | 'max' | 'space-between';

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
   * 'fixed' keeps the user-set width. Defaults to 'hug' on creation.
   * Optional for backward compatibility with older snapshots; missing is treated as 'hug'.
   */
  widthSizing?: ContainerSizingMode;
  /** Container sizing along Y. See widthSizing. */
  heightSizing?: ContainerSizingMode;
}

/** Per-child layout properties stored on each child node */
export interface LayoutChildConfig {
  /** Sizing along parent's primary axis */
  sizingAlongPrimary: SizingMode;
  /** Sizing along parent's cross axis */
  sizingAlongCross: SizingMode;
  /** When true, child is removed from auto-layout flow (position: absolute) */
  isAbsolute: boolean;
}
