/** Expanded modal dimensions also used by the on-screen anchor clamp. */
export const MANAGER_MODAL_W = 560;
export const MANAGER_MODAL_H = 480;
export const MANAGER_MINIMIZED_W = 200;

/** Shared surface styles keep rendering and positioning on one source of truth. */
export const MANAGER_MODAL_STYLE = {
  width: MANAGER_MODAL_W,
  height: MANAGER_MODAL_H,
} as const;

export const MANAGER_MINIMIZED_STYLE = {
  width: MANAGER_MINIMIZED_W,
} as const;
