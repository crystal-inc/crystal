import { Tooltip } from '@repo/ui-kit/overlays';
import { useState } from 'react';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { Check, ChevronDown, File, Globe, Plus, X } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  useSplitPaneControl,
  useSplitPaneHalf,
  type SplitPaneHalf,
} from '@/features/editor/core/hooks/useSplitPaneControl';
import type { SplitHalfChoice } from '@/features/editor/core/hooks/useEditorTabActions';
import {
  CONTROL_HEIGHT,
  CONTROL_TILE_CLASS,
  CONTROL_TILE_RESTING_CLASS,
} from '@/shared/app-shell';

const TILE_BUTTON_CLASS =
  'flex h-full items-center rounded-[10px] text-app-label-muted transition-colors hover:bg-app-control-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/30 outline-none';
const MENU_ROW_CLASS =
  'flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-section-label font-medium text-app-inverted-foreground transition-colors hover:bg-app-inverted-foreground/10 focus-visible:ring-2 focus-visible:ring-app-inverted-foreground/30 disabled:cursor-default disabled:hover:bg-transparent';

/**
 * One half of the split on screen: which view it shows, a switch to show
 * another there instead, and a close. Nothing outside a split, or while the
 * half is still choosing what goes there.
 */
export function SplitPaneTile({
  paneId,
  className,
}: {
  /** `main` or `side`: the half this tile belongs to. */
  paneId: string;
  className?: string;
}) {
  const shown = useSplitPaneHalf(paneId);
  if (!shown) return null;
  return <Tile shown={shown} className={className} />;
}

function Tile({
  shown,
  className,
}: {
  shown: SplitPaneHalf;
  className?: string;
}) {
  const control = useSplitPaneControl(shown);
  const [open, setOpen] = useState(false);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const choose = (choice: SplitHalfChoice) => {
    setOpen(false);
    control.choose(choice);
  };
  return (
    <div
      role='group'
      aria-label={`Split view: ${control.title}`}
      style={{ height: CONTROL_HEIGHT }}
      className={cn(
        CONTROL_TILE_CLASS,
        // Over a canvas it is raised like the controls beside it; in a
        // browser's header it is one more of the header's controls.
        control.kind === 'browser' ? null : CONTROL_TILE_RESTING_CLASS,
        'pointer-events-auto shrink-0 gap-0.5 p-0.5 active:scale-100',
        className,
      )}
    >
      <Tooltip label='Switch view'>
        <button
          ref={setTrigger}
          type='button'
          aria-haspopup='menu'
          aria-expanded={open}
          aria-label={`Switch view, ${control.title}`}
          onClick={() => setOpen((value) => !value)}
          className={cn(
            TILE_BUTTON_CLASS,
            'min-w-0 flex-1 justify-start gap-1.5 pr-1.5 pl-2 text-section-label font-medium',
            open && 'bg-app-control-hover text-foreground',
          )}
        >
          {/* A page is named by its name alone; a browser carries its globe. */}
          {control.kind === 'browser' ? (
            <Globe size={14} strokeWidth={1.75} aria-hidden='true' />
          ) : null}
          <span className='max-w-[140px] truncate'>{control.title}</span>
          <ChevronDown size={12} strokeWidth={1.75} aria-hidden='true' />
        </button>
      </Tooltip>
      <Tooltip label='Close view'>
        <button
          type='button'
          aria-label={`Close ${control.title}`}
          onClick={control.close}
          className={cn(
            TILE_BUTTON_CLASS,
            'w-[26px] justify-center text-foreground',
          )}
        >
          <X size={16} strokeWidth={1.75} aria-hidden='true' />
        </button>
      </Tooltip>
      {open && trigger ? (
        <Popover
          anchor={trigger}
          onClose={() => setOpen(false)}
          placement='bottom-end'
          gap={6}
          surface='bare'
        >
          <FloatingContainer
            role='menu'
            aria-label='Switch view'
            tone='inverted'
            className='max-h-[min(420px,70vh)] w-[220px] overflow-y-auto p-1.5'
          >
            {control.options.map((option) => {
              const Icon = option.kind === 'browser' ? Globe : File;
              return (
                <button
                  key={option.key}
                  type='button'
                  role='menuitemradio'
                  aria-checked={option.current}
                  disabled={!option.choice}
                  onClick={() => option.choice && choose(option.choice)}
                  className={MENU_ROW_CLASS}
                >
                  <Icon size={14} strokeWidth={1.75} aria-hidden='true' />
                  <span className='min-w-0 flex-1 truncate'>
                    {option.title}
                  </span>
                  {option.current ? (
                    <Check size={12} strokeWidth={2} aria-hidden='true' />
                  ) : null}
                </button>
              );
            })}
            <div
              role='separator'
              className='mx-1 my-1 h-px bg-app-inverted-foreground/15'
            />
            <button
              type='button'
              role='menuitem'
              onClick={() => choose({ kind: 'new-page' })}
              className={MENU_ROW_CLASS}
            >
              <Plus size={14} strokeWidth={1.75} aria-hidden='true' />
              New page
            </button>
            {control.browserAvailable ? (
              <button
                type='button'
                role='menuitem'
                onClick={() => choose({ kind: 'new-browser' })}
                className={MENU_ROW_CLASS}
              >
                <Plus size={14} strokeWidth={1.75} aria-hidden='true' />
                New browser
              </button>
            ) : null}
          </FloatingContainer>
        </Popover>
      ) : null}
    </div>
  );
}
