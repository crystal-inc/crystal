import { motion, useTransform } from 'framer-motion';
import {
  APP_SHELL_BAR_HEIGHT,
  APP_SHELL_FOREGROUND_Z_INDEX,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell/metrics';
import type { PanelRevealMotion } from '@/shared/panel';
import { TITLEBAR_SEPARATOR_CLASS_NAME } from '@/shared/app-shell/titlebarStyles';

/**
 * The line between the sidebar's part of the titlebar and the tabs: the
 * container's edge, continued. The folded sidebar has none, since the window's
 * own controls reach past that edge.
 */
export function TitlebarDivider({ sidebar }: { sidebar: PanelRevealMotion }) {
  // The container's outline lies half a pixel outside its box.
  const left = useTransform(
    sidebar.width,
    (width) => width + WORK_SURFACE_GUTTER - 0.5,
  );
  return (
    <motion.div
      aria-hidden='true'
      className='pointer-events-none absolute top-0 flex items-center'
      style={{
        left,
        opacity: sidebar.progress,
        height: APP_SHELL_BAR_HEIGHT,
        zIndex: APP_SHELL_FOREGROUND_Z_INDEX,
      }}
    >
      <span className={TITLEBAR_SEPARATOR_CLASS_NAME} />
    </motion.div>
  );
}
