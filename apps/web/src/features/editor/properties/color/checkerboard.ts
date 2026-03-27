/** Checkerboard transparency pattern for color swatches and alpha sliders. */
export const CHECKERBOARD_STYLE = {
  backgroundImage:
    'linear-gradient(45deg, var(--color-surface-tertiary) 25%, transparent 25%, transparent 75%, var(--color-surface-tertiary) 75%), ' +
    'linear-gradient(45deg, var(--color-surface-tertiary) 25%, transparent 25%, transparent 75%, var(--color-surface-tertiary) 75%)',
  backgroundSize: '8px 8px',
  backgroundPosition: '0 0, 4px 4px',
} as const;
