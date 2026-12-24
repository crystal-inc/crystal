import {
  MEASURE_LABEL_INK,
  MEASURE_LABEL_PILL_PAD_X_PX,
  MEASURE_LABEL_PILL_PAD_Y_PX,
  MEASURE_LABEL_PILL_RADIUS_PX,
} from '../../config';
import { type FlatChromeLabel } from './encodeChrome';

/**
 * How a value is written over what it measures: white on a plate of the
 * colour its lines are drawn in, so no line, hatch or content runs through it.
 */
export function labelPlate(
  accent: number,
): Required<Pick<FlatChromeLabel, 'color' | 'pill'>> {
  return {
    color: MEASURE_LABEL_INK,
    pill: {
      background: accent,
      border: accent,
      padXPx: MEASURE_LABEL_PILL_PAD_X_PX,
      padYPx: MEASURE_LABEL_PILL_PAD_Y_PX,
      radiusPx: MEASURE_LABEL_PILL_RADIUS_PX,
    },
  };
}
