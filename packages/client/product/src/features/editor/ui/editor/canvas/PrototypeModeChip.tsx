import { X } from '@repo/ui-kit/icons';
import { usePrototypeMode } from '@/features/editor/core/hooks/usePrototypeMode';
import { usePresenting } from '@/features/editor/core/hooks/useTool';
import { PROTOTYPE_MODE_SHORTCUT_LABEL } from '@/features/editor/core/constants';

/**
 * The canvas's own sign that Prototype mode is on: a chip above the tools,
 * next to where the user is working rather than in the panel tab, with ✕ to
 * leave the mode. The shell places it with the toolbar, whose place no card
 * over the canvas takes. Hidden while the canvas is played.
 */
export function PrototypeModeChip() {
  const mode = usePrototypeMode();
  const presenting = usePresenting();
  if (!mode.active || presenting) return null;
  return (
    <div
      role='group'
      aria-label='Prototype mode'
      className='pointer-events-auto flex h-7 items-center gap-1 rounded-full pr-1 pl-3 text-label font-medium shadow-sm'
      style={{
        background: 'var(--prototype, var(--foreground))',
        color: 'var(--prototype-foreground, var(--background))',
      }}
    >
      <span>Prototype</span>
      <button
        type='button'
        aria-label='Exit prototype mode'
        title={`Exit prototype mode (${PROTOTYPE_MODE_SHORTCUT_LABEL})`}
        onClick={mode.exit}
        className='flex size-5 cursor-pointer items-center justify-center rounded-full opacity-80 transition-opacity hover:opacity-100'
      >
        <X size={12} aria-hidden />
      </button>
    </div>
  );
}
