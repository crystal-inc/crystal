import type { Bounds } from '@repo/engine/geometry';
import { Flag, PlaySolid } from '@repo/ui-kit/icons';

/** How far above the screen the flag sits: clear of the screen's own name label. */
const FLAG_LIFT = 24;

/**
 * A flow's Start flag over the LEFT corner of the screen it starts on, where a
 * screen's name reads: `⚑ Onboarding ▶`. The name selects the screen; ▶ plays
 * that flow.
 */
export function PrototypeFlowFlag({
  name,
  rect,
  onSelect,
  onPlay,
}: {
  name: string;
  /** The screen, in surface px. */
  rect: Bounds;
  onSelect(): void;
  onPlay(): void;
}) {
  return (
    <div
      role='group'
      aria-label={`Flow start: ${name}`}
      className='pointer-events-auto absolute flex max-w-60 items-center rounded-md text-caption font-medium whitespace-nowrap'
      style={{
        left: rect.x,
        top: rect.y - FLAG_LIFT,
        transform: 'translateY(-100%)',
        background: 'var(--prototype)',
        color: 'var(--prototype-foreground)',
      }}
    >
      <button
        type='button'
        aria-label={`Select ${name}'s start screen`}
        className='flex min-w-0 items-center gap-1 py-0.5 pr-1 pl-1.5'
        onClick={onSelect}
      >
        <Flag size={12} aria-hidden />
        <span className='truncate'>{name}</span>
      </button>
      <button
        type='button'
        aria-label={`Play ${name}`}
        className='flex items-center rounded-r-md py-0.5 pr-1.5 pl-1 hover:opacity-80'
        onClick={onPlay}
      >
        <PlaySolid size={10} aria-hidden />
      </button>
    </div>
  );
}
