import { type ReactNode } from 'react';
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type Transition,
  type Variants,
} from 'framer-motion';

import type { ViewStackDirection } from './useViewStack';

export interface ViewStackViewProps {
  /**
   * Identity of the view currently being shown. A change here drives the
   * cross-slide: the old `viewKey` exits, the new one enters.
   */
  viewKey: string;
  /** Slide direction from the stack — 1 = forward (push), -1 = back. */
  direction: ViewStackDirection;
  /** The host-rendered content for the current view. */
  children: ReactNode;
  /** Extra classes for the clipping container. */
  className?: string;
}

const SPRING: Transition = {
  type: 'spring',
  stiffness: 520,
  damping: 42,
  mass: 0.9,
};

/**
 * Variants are `custom`-driven by the slide direction so a single declaration
 * covers both push (enter-from-right / exit-left) and pop (the mirror).
 *
 * `enter` / `exit` receive `direction`:
 *   forward (1):  incoming starts at +100% → 0; outgoing leaves to -100%
 *   back   (-1):  incoming starts at -100% → 0; outgoing leaves to +100%
 */
const slideVariants: Variants = {
  enter: (direction: ViewStackDirection) => ({
    x: `${direction * 100}%`,
    opacity: 0,
  }),
  center: {
    x: '0%',
    opacity: 1,
  },
  exit: (direction: ViewStackDirection) => ({
    x: `${direction * -100}%`,
    opacity: 0,
  }),
};

/** Reduced-motion: no horizontal travel, just an opacity swap. */
const fadeVariants: Variants = {
  enter: { opacity: 0 },
  center: { opacity: 1 },
  exit: { opacity: 0 },
};

/**
 * Renders the current view's content with a horizontal drill-down slide keyed
 * by `viewKey`.
 *
 * Variable view heights: the container is `relative` and `AnimatePresence
 * mode="popLayout"` lifts the OUTGOING view out of layout flow (framer-motion
 * pins it `position: absolute` at its measured size during exit). The container
 * therefore sizes to the INCOMING view and the box never jumps or clips
 * vertically — do NOT remove `mode="popLayout"`. The parent
 * owns any height cap / scroll (e.g. a height-capped popover); this component
 * only clips the horizontal travel (`overflow-x: hidden`).
 *
 * Respects `prefers-reduced-motion`: the x-slide is dropped in favour of an
 * instant opacity swap.
 */
export function ViewStackView({
  viewKey,
  direction,
  children,
  className,
}: ViewStackViewProps) {
  const reduceMotion = useReducedMotion();
  const variants = reduceMotion ? fadeVariants : slideVariants;
  const transition = reduceMotion ? { duration: 0 } : SPRING;

  return (
    <div
      className={className}
      style={{ position: 'relative', overflowX: 'hidden', width: '100%' }}
    >
      <AnimatePresence initial={false} custom={direction} mode="popLayout">
        <motion.div
          key={viewKey}
          custom={direction}
          variants={variants}
          initial="enter"
          animate="center"
          exit="exit"
          transition={transition}
          style={{ width: '100%' }}
        >
          {children}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
