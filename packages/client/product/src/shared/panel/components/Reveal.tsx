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

/**
 * Resize follows the pointer directly; only opening and closing interpolate.
 * `foldedSize` is the width a closed panel keeps, for one that folds.
 */
export function usePanelRevealMotion(
  open: boolean,
  size: number,
  foldedSize = 0,
): PanelRevealMotion {
  const progress = useMotionValue(open ? 1 : 0);
  const width = useTransform(
    () => foldedSize + progress.get() * (size - foldedSize),
  );
  return { progress, width };
}

interface PanelRevealProps {
  open: boolean;
  size: number;
  /**
   * It folds instead of leaving: closed, it stays in use at the width its
   * `reveal` keeps, and its body lays itself out in the width there is.
   */
  folds?: boolean;
  reveal?: PanelRevealMotion;
  as?: 'section' | 'nav';
  id?: string;
  'aria-label': string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
  handle?: ReactNode;
}

function usePanelRevealTransition() {
  return {
    duration: useReducedMotion() ? 0 : 0.1,
    ease: [0.23, 1, 0.32, 1] as const,
  };
}

/** What is there only while its panel is open: at the open panel's width all along, clipped as it leaves. */
export function PanelRevealBody({
  open,
  size,
  children,
}: {
  open: boolean;
  size: number;
  children: ReactNode;
}) {
  const transition = usePanelRevealTransition();
  return (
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
  );
}

/**
 * A box as wide as its panel while `open`, and narrowed to `foldedSize` once closed; its height is
 * its content's own.
 */
export function PanelFold({
  open,
  size,
  foldedSize,
  className,
  children,
}: {
  open: boolean;
  size: number;
  foldedSize: number;
  className?: string;
  children: ReactNode;
}) {
  const { progress, width } = usePanelRevealMotion(open, size, foldedSize);
  const transition = usePanelRevealTransition();
  const style: MotionStyle & { '--panel-reveal': MotionValue<number> } = {
    width,
    '--panel-reveal': progress,
  };
  return (
    <motion.div
      className={cn('flex min-h-0 flex-col', className)}
      initial={false}
      animate={{ '--panel-reveal': open ? 1 : 0 }}
      transition={transition}
      style={style}
    >
      {children}
    </motion.div>
  );
}

/** A clipped, fixed-width body with a shared, interruptible 100 ms reservation. */
export function PanelReveal({
  open,
  size,
  folds = false,
  reveal,
  as = 'section',
  children,
  handle,
  className,
  style,
  ...props
}: PanelRevealProps) {
  const local = usePanelRevealMotion(open, size);
  const { progress, width } = reveal ?? local;
  const transition = usePanelRevealTransition();
  const trackStyle: MotionStyle & { '--panel-reveal': MotionValue<number> } = {
    ...style,
    width,
    '--panel-reveal': progress,
  };
  const Track = as === 'nav' ? motion.nav : motion.section;
  const track = useRef<HTMLElement>(null);
  const gone = !open && !folds;
  // Exit content stays mounted briefly; release its focus after child editors
  // have committed, so a hidden input cannot keep owning keyboard shortcuts.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (
      gone &&
      active instanceof HTMLElement &&
      track.current?.contains(active)
    ) {
      active.blur();
    }
  }, [gone]);
  return (
    <Track
      {...props}
      ref={track}
      aria-hidden={gone}
      inert={gone}
      className={cn('relative h-full min-h-0 shrink-0', className)}
      initial={false}
      animate={{ '--panel-reveal': open ? 1 : 0 }}
      transition={transition}
      style={trackStyle}
    >
      <div className='absolute inset-0 overflow-hidden'>
        {folds ? (
          <div className='relative flex h-full min-h-0 flex-col'>
            {children}
          </div>
        ) : (
          <PanelRevealBody open={open} size={size}>
            {children}
          </PanelRevealBody>
        )}
      </div>
      {open ? handle : null}
    </Track>
  );
}
