interface SliderKeyboardOptions {
  min: number;
  max: number;
  step: number;
  pageStep?: number;
}

const DEFAULT_PAGE_STEP_MULTIPLIER = 10;
const SLIDER_VALUE_ROUNDING_FACTOR = 1e10;

/** Returns the next value for standard ARIA slider keys, or null otherwise. */
export function sliderValueFromKey(
  key: string,
  value: number,
  {
    min,
    max,
    step,
    pageStep = step * DEFAULT_PAGE_STEP_MULTIPLIER,
  }: SliderKeyboardOptions,
): number | null {
  let next: number;
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      next = value - step;
      break;
    case 'ArrowRight':
    case 'ArrowUp':
      next = value + step;
      break;
    case 'PageDown':
      next = value - pageStep;
      break;
    case 'PageUp':
      next = value + pageStep;
      break;
    case 'Home':
      return min;
    case 'End':
      return max;
    default:
      return null;
  }

  const clamped = Math.min(max, Math.max(min, next));
  return (
    Math.round(clamped * SLIDER_VALUE_ROUNDING_FACTOR) /
    SLIDER_VALUE_ROUNDING_FACTOR
  );
}
