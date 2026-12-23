import { motion } from 'framer-motion';
import { ACTIVE_SURFACE_CLASS } from '@repo/ui-kit/buttons/activeSurface';

/** The single animated selection surface shared by toolbar destinations. */
export function SelectionBubble() {
  return (
    <motion.div
      // Decoration, and the only thing in a tool button that is not the tool:
      // it slides between destinations, so leaving it in the accessibility tree
      // puts a moving object inside a control that has not moved.
      aria-hidden
      layoutId='primary-toolbar-selection'
      data-toolbar-selection-bubble
      className={`pointer-events-none absolute inset-0 z-0 rounded-lg ${ACTIVE_SURFACE_CLASS}`}
      transition={{ type: 'spring', stiffness: 500, damping: 38 }}
    />
  );
}
