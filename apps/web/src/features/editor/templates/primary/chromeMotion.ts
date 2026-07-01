import type { Transition } from 'framer-motion';

/**
 * Shared-layout ids for the chrome's morphing elements. Each id appears on TWO
 * mutually-exclusive elements — one in the expanded chrome (rail logo / panel-
 * header title + toggle), one in the collapsed `WorkspacePill` — so framer-motion
 * "magic-moves" them between the two states when the collapse flag flips.
 */
export const CHROME_LAYOUT_ID = {
  logo: 'workspace-chrome-logo',
  identity: 'workspace-chrome-identity',
  toggle: 'workspace-chrome-toggle',
} as const;

/** One transition for every chrome morph, so the logo / title / toggle move in
 *  lockstep instead of drifting apart. */
export const CHROME_LAYOUT_TRANSITION: Transition = {
  duration: 0.28,
  ease: [0.4, 0, 0.2, 1],
};
