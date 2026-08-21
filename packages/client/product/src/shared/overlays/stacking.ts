export const TOKEN_PICKER_Z_INDEX = 1000;

/** Layers used by a color picker opened from inside the token picker. */
export const TOKEN_PICKER_COLOR_PICKER_STACKING = {
  surfaceZIndex: TOKEN_PICKER_Z_INDEX + 1,
  nestedOverlayZIndex: TOKEN_PICKER_Z_INDEX + 2,
} as const;
