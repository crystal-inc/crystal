import { useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { previewStyle } from '@/shared/utils/workspaceGradient';
import { useVariableManagerVisibility } from '../manager/hooks/useVariableManagerVisibility';
import { VariablesView } from './VariablesView';

/**
 * The Assets-tab variables entry. Collapsed, it's a branded gradient rectangle
 * (the same `previewStyle` the workspace cards use) labeled "Variables".
 * Clicking it EXPANDS IN PLACE — within the Assets column, with nothing in the
 * sidebar disappearing — into the white variables card, whose header is the
 * gradient band from `VariablesView` (so the gradient "grew" into the card).
 *
 * The expand/collapse animates the card's `height: 0 → auto` + opacity via
 * framer-motion; `prefers-reduced-motion` swaps the height tween for an instant
 * cut. The ⤢ pop-out opens the advanced `VariableManager` beside the panel and
 * collapses the inline card.
 */
export function VariablesExpandable() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  const { toggle } = useVariableManagerVisibility();

  const handlePopOut = () => {
    toggle(ref);
    setOpen(false);
  };

  return (
    <div ref={ref} className="px-2">
      {/* The collapsed trigger renders whenever the card is closed — instant, no
       *  exit animation to wait on (so collapse returns it immediately). Only the
       *  card's expand/collapse is animated, in `AnimatePresence` below. */}
      {!open && (
        <button
          type="button"
          aria-label="Variables"
          onClick={() => setOpen(true)}
          className="relative block w-full h-20 rounded-xl overflow-hidden cursor-pointer"
        >
          {/* Gradient + soft top sheen + centered white label. */}
          <span className="absolute inset-0" style={previewStyle('variables')} />
          <span className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent" />
          <span className="absolute inset-0 flex select-none items-center justify-center font-medium text-[13px] text-white">
            Variables
          </span>
        </button>
      )}

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="card"
            initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
            animate={reduceMotion ? { opacity: 1 } : { height: 'auto', opacity: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 42, mass: 0.9 }}
            style={{ overflow: 'hidden' }}
            className="rounded-xl overflow-hidden border border-[var(--panel-separator)]"
          >
            <VariablesView onClose={() => setOpen(false)} onPopOut={handlePopOut} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
