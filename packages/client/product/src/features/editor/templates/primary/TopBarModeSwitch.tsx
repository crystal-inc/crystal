import { useState } from 'react';
import {
  Check,
  ChevronDown,
  Code,
  RulerVertical,
  type IconComponent,
} from '@repo/ui-kit/icons';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  CONTROL_HEIGHT,
  CONTROL_TILE_ACTIVE_CLASS,
  CONTROL_TILE_CLASS,
} from '@/shared/app-shell';

/** Which surface the editor shows for the open workspace. */
export type EditorSurfaceMode = 'design' | 'code';

interface ModeOption {
  value: EditorSurfaceMode;
  label: string;
  Icon: IconComponent;
}

const MODES: readonly ModeOption[] = [
  { value: 'design', label: 'Design', Icon: RulerVertical },
  { value: 'code', label: 'Code', Icon: Code },
];

/**
 * Design / Code select of the top bar's trailing cluster. Nothing consumes the
 * mode yet, so the choice lives here; the day a code surface exists, the state
 * lifts to whatever owns that surface and this becomes a controlled control.
 *
 * It is the ZOOM CAPSULE's pattern, one row up — a control showing the current
 * value that turns into the engaged black tile only WHILE its menu is open, and
 * an inverted floating card for the menu itself — except at REST it follows the
 * bar it lives in rather than the work surface below. The zoom capsule's white
 * resting tile reads against the canvas sheet; this control sits in the WHITE
 * titlebar, where a white tile is a box nobody can see. The bar's own resting
 * vocabulary is Play's, next door: quiet glyphs, no fill, a hover surface. The
 * black tile stays reserved for "engaged right now" — the toolbar's live tool,
 * an open menu — so it appears only while this one is open.
 */
export function TopBarModeSwitch() {
  const [mode, setMode] = useState<EditorSurfaceMode>('design');
  const [open, setOpen] = useState(false);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);

  const current = MODES.find((option) => option.value === mode) ?? MODES[0]!;

  return (
    <>
      <button
        ref={setTrigger}
        type='button'
        aria-label='Editor mode'
        aria-haspopup='listbox'
        aria-expanded={open}
        onClick={() => setOpen((wasOpen) => !wasOpen)}
        style={{ height: CONTROL_HEIGHT }}
        className={cn(
          CONTROL_TILE_CLASS,
          open
            ? CONTROL_TILE_ACTIVE_CLASS
            : 'text-foreground-secondary hover:bg-app-control-hover hover:text-foreground',
          'shrink-0 gap-2 px-2.5 text-section-label font-medium',
        )}
      >
        <current.Icon aria-hidden='true' size={14} strokeWidth={1.75} />
        <span>{current.label}</span>
        <ChevronDown
          aria-hidden='true'
          size={12}
          strokeWidth={1.75}
          className={cn('transition-transform', open && 'rotate-180')}
        />
      </button>

      {open && trigger ? (
        <Popover
          anchor={trigger}
          onClose={() => setOpen(false)}
          placement='bottom-end'
          gap={6}
          surface='bare'
        >
          <FloatingContainer
            role='listbox'
            aria-label='Editor mode'
            tone='inverted'
            className='w-[160px] p-1.5'
          >
            {MODES.map((option) => {
              const selected = option.value === mode;
              return (
                <button
                  key={option.value}
                  type='button'
                  role='option'
                  aria-selected={selected}
                  onClick={() => {
                    setMode(option.value);
                    setOpen(false);
                  }}
                  className='flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-section-label font-medium text-app-inverted-foreground transition-colors hover:bg-app-inverted-foreground/10 focus-visible:ring-2 focus-visible:ring-app-inverted-foreground/30'
                >
                  <option.Icon aria-hidden='true' size={14} strokeWidth={1.75} />
                  <span className='flex-1'>{option.label}</span>
                  {selected && (
                    <Check aria-hidden='true' size={12} strokeWidth={2} />
                  )}
                </button>
              );
            })}
          </FloatingContainer>
        </Popover>
      ) : null}
    </>
  );
}
