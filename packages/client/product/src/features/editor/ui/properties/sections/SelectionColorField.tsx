import type { Paint } from '@repo/paint';
import { ColorSwatch } from '@repo/ui-kit/color';
import { SelectPoint3d } from '@repo/ui-kit/icons';
import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { cn } from '@repo/ui-kit/utils/cn';
import { getLeafName } from '@/features/tokens/shared/domain/pathUtils';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';

type PickerTab = 'paint' | 'tokens';

/**
 * One color of the selection, in half a row: its swatch and its name, which
 * open the picker that edits it. The end of the field says its opacity when it
 * is not whole, and gives way to the way to the tokens under the pointer.
 */
export function SelectionColorField({
  index,
  paint,
  label,
  bound,
  opacity,
  disabled,
  offersTokens,
  onOpen,
}: {
  index: number;
  paint: Paint;
  label: string;
  /** A token gives the color, and `label` is its path; the field has room for its name. */
  bound: boolean;
  /** 0 to 1. */
  opacity: number;
  disabled: boolean;
  /** The color can take a token it does not have yet. */
  offersTokens: boolean;
  onOpen: (anchor: HTMLElement, tab: PickerTab) => void;
}) {
  const percent = Math.round(opacity * 100);
  return (
    <div
      role='group'
      aria-label={`Selection color ${index + 1}`}
      aria-disabled={disabled || undefined}
      className={cn(
        'group/color flex h-control min-w-0 items-center rounded-md transition-colors hover:bg-surface-hover',
        FIELD_SURFACE_CLASS,
      )}
    >
      <button
        type='button'
        data-selection-color-picker-trigger=''
        aria-label={`Edit selection color ${label}`}
        className='flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-md pr-1 pl-1 text-left focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:outline-none focus-visible:ring-inset'
        onClick={(event) => onOpen(event.currentTarget, 'paint')}
      >
        <ColorSwatch paint={paint} size={16} appearance='flat' />
        <OverflowFadeText
          title={bound ? label : undefined}
          className='min-w-0 flex-1 text-control text-foreground-secondary'
        >
          {bound ? getLeafName(label) : label}
        </OverflowFadeText>
      </button>
      {percent < 100 || offersTokens ? (
        <span className='grid shrink-0 items-center justify-items-end pr-0.5 [&>*]:[grid-area:1/1]'>
          {percent < 100 ? (
            <span
              className={cn(
                'pr-1.5 text-control tabular-nums text-app-label-muted',
                offersTokens &&
                  'group-focus-within/color:opacity-0 group-hover/color:opacity-0',
              )}
            >
              {percent}%
            </span>
          ) : null}
          {offersTokens ? (
            <button
              type='button'
              data-selection-color-picker-trigger=''
              aria-label={`Apply token to selection color ${label}`}
              className='flex size-5 items-center justify-center rounded-md text-foreground-muted opacity-0 group-focus-within/color:opacity-100 group-hover/color:opacity-100 hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:outline-none'
              onClick={(event) => onOpen(event.currentTarget, 'tokens')}
            >
              <SelectPoint3d size={14} />
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}
