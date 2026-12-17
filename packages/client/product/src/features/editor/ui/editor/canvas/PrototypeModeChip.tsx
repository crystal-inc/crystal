import { X } from '@repo/ui-kit/icons';
import { usePresenting, usePrototypeMode } from '@/features/editor/core/hooks';
import { PROTOTYPE_MODE_SHORTCUT_LABEL } from '@/features/editor/core/constants';
import { useCanvasViewVisibleRect } from '@/features/editor/core/hooks/useCanvasViewVisibleRect';

const INSET = 12;

/**
 * The canvas's own sign that Prototype mode is on: a chip in the view's top
 * left corner, next to where the user is working rather than in the panel
 * tab, with ✕ to leave the mode. Hidden while the canvas is played.
 */
export function PrototypeModeChip() {
  const mode = usePrototypeMode();
  const presenting = usePresenting();
  if (!mode.active || presenting) return null;
  return <ModeChip onExit={mode.exit} />;
}

/** Reads the view only once the chip shows: an editing canvas never pays for it. */
function ModeChip({ onExit }: { onExit: () => void }) {
  const visible = useCanvasViewVisibleRect();
  return (
    <div
      role='group'
      aria-label='Prototype mode'
      className='pointer-events-auto absolute flex h-7 items-center gap-1 rounded-full pr-1 pl-3 text-label font-medium shadow-sm'
      style={{
        left: (visible?.x ?? 0) + INSET,
        top: (visible?.y ?? 0) + INSET,
        zIndex: 38,
        background: 'var(--prototype, var(--foreground))',
        color: 'var(--prototype-foreground, var(--background))',
      }}
    >
      <span>Prototype</span>
      <button
        type='button'
        aria-label='Exit prototype mode'
        title={`Exit prototype mode (${PROTOTYPE_MODE_SHORTCUT_LABEL})`}
        onClick={onExit}
        className='flex size-5 cursor-pointer items-center justify-center rounded-full opacity-80 transition-opacity hover:opacity-100'
      >
        <X size={12} aria-hidden />
      </button>
    </div>
  );
}
