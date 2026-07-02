import type { Transition } from 'framer-motion';

/**
 * Shared-layout ids for the shell's morphing elements. Each id appears on TWO
 * mutually-exclusive elements — one in the expanded shell (rail logo / panel-
 * header title + toggle), one in the collapsed `WorkspacePill` — so framer-motion
 * "magic-moves" them between the two states when the collapse flag flips.
 */
export const SHELL_LAYOUT_ID = {
  logo: 'workspace-shell-logo',
  identity: 'workspace-shell-identity',
  toggle: 'workspace-shell-toggle',
} as const;

/** One transition for every shell morph, so the logo / title / toggle move in
 *  lockstep instead of drifting apart. */
export const SHELL_LAYOUT_TRANSITION: Transition = {
  duration: 0.28,
  ease: [0.4, 0, 0.2, 1],
};
