export const VARIABLE_PICKER_Z_INDEX = 1000;

/** Layers used by a color picker opened from inside the variable picker. */
export const VARIABLE_PICKER_COLOR_PICKER_STACKING = {
  surfaceZIndex: VARIABLE_PICKER_Z_INDEX + 1,
  nestedOverlayZIndex: VARIABLE_PICKER_Z_INDEX + 2,
} as const;
