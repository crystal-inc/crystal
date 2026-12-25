import { useTransform, type MotionValue } from 'framer-motion';
import {
  TITLEBAR_LEADING_OFFSET,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell/metrics';

/** From the sidebar's edge: past the container's own edge and the line over it. */
const PAST_EDGE = WORK_SURFACE_GUTTER + 7;
/**
 * From the window's edge: the first tab's icon as far from the window's controls
 * as from that line. The offset is for a button, whose icon stands further in.
 */
const PAST_CONTROLS = `${TITLEBAR_LEADING_OFFSET} - 4px`;

/**
 * The leading padding of the titlebar's row beside a sidebar `sidebarWidth`
 * wide: past the container's edge, or what still has to clear the window's
 * controls while the sidebar is narrower than those.
 */
export function useTitlebarStart(
  sidebarWidth: MotionValue<number>,
): MotionValue<string> {
  return useTransform(
    sidebarWidth,
    (width) => `max(${PAST_EDGE}px, ${PAST_CONTROLS} - ${width}px)`,
  );
}
