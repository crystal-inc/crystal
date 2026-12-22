import {
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useTransform,
  type MotionValue,
  type MotionStyle,
} from 'framer-motion';
import { cn } from '@repo/ui-kit/utils/cn';

export interface PanelRevealMotion {
  progress: MotionValue<number>;
  width: MotionValue<number>;
}

/** How a panel slides open or shut: whatever slides in beside it moves the same way. */
export const PANEL_REVEAL_TRANSITION = {
  duration: 0.1,
  ease: [0.23, 1, 0.32, 1],
} as const;

/** Resize follows the pointer directly; only opening and closing interpolate. */
export function usePanelRevealMotion(
  open: boolean,
  size: number,
): PanelRevealMotion {
  const progress = useMotionValue(open ? 1 : 0);
  const width = useTransform(() => progress.get() * size);
  return { progress, width };
}

interface PanelRevealProps {
  open: boolean;
  immediate?: boolean;
  size: number;
  reveal?: PanelRevealMotion;
  /** Space outside the left edge for a shadow, without widening the panel. */
  leftShadowSpace?: number;
  as?: 'section' | 'nav';
  id?: string;
  'aria-label': string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
  handle?: ReactNode;
}

/** A clipped, fixed-width body with a shared, interruptible 100 ms reservation. */
export function PanelReveal({
  open,
  immediate = false,
  size,
  reveal,
  leftShadowSpace = 0,
  as = 'section',
  children,
  handle,
  className,
  style,
  ...props
}: PanelRevealProps) {
  const local = usePanelRevealMotion(open, size);
  const { progress, width } = reveal ?? local;
  const reduceMotion = useReducedMotion();
  const transition = {
    ...PANEL_REVEAL_TRANSITION,
    duration: reduceMotion || immediate ? 0 : PANEL_REVEAL_TRANSITION.duration,
  };
  const trackStyle: MotionStyle & { '--panel-reveal': MotionValue<number> } = {
    ...style,
    width,
    '--panel-reveal': progress,
  };
  const Track = as === 'nav' ? motion.nav : motion.section;
  const track = useRef<HTMLElement>(null);
  // Exit content stays mounted briefly; release its focus after child editors
  // have committed, so a hidden input cannot keep owning keyboard shortcuts.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (
      !open &&
      active instanceof HTMLElement &&
      track.current?.contains(active)
    ) {
      active.blur();
    }
  }, [open]);
  return (
    <Track
      {...props}
      ref={track}
      aria-hidden={!open}
      inert={!open}
      className={cn('relative h-full min-h-0 shrink-0', className)}
      initial={false}
      animate={{ '--panel-reveal': open ? 1 : 0 }}
      transition={transition}
      style={trackStyle}
    >
      <div
        className='absolute inset-0 overflow-hidden'
        style={{ left: -leftShadowSpace, paddingLeft: leftShadowSpace }}
      >
        <AnimatePresence initial={false}>
          {open ? (
            <motion.div
              key='body'
              className='relative flex h-full min-h-0 flex-col'
              style={{ width: size }}
              initial={false}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={transition}
            >
              {children}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
      {open ? handle : null}
    </Track>
  );
}
