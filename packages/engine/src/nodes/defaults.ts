export const DEFAULT_TRANSFORM = {
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  rotation: 0,
};

export const DEFAULT_APPEARANCE = {
  opacity: 1,
  visible: true,
  locked: false,
  blendMode: 'normal' as const,
};

export const DEFAULT_LAYOUT_CHILD = {
  sizingAlongPrimary: 'fixed' as const,
  sizingAlongCross: 'fixed' as const,
  isAbsolute: false,
};
