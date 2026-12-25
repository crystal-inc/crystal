import { ChevronLeft } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { HEADER_ICON_BUTTON_CLASS_NAME } from '@/shared/app-shell/controls/headerButton';

/** Names a view opened inside the panel. Its two parts stand under the column's close button and title. */
export function BackHeading({
  title,
  backLabel,
  onBack,
  autoFocus,
  disabled,
}: {
  readonly title: string;
  readonly backLabel: string;
  readonly onBack: () => void;
  readonly autoFocus?: boolean;
  readonly disabled?: boolean;
}) {
  return (
    <div className='flex h-6 shrink-0 items-center gap-2'>
      <Tooltip label={backLabel}>
        <button
          type='button'
          autoFocus={autoFocus}
          disabled={disabled}
          aria-label={backLabel}
          onClick={onBack}
          className={cn(
            HEADER_ICON_BUTTON_CLASS_NAME,
            'disabled:cursor-not-allowed disabled:opacity-40',
          )}
        >
          <ChevronLeft aria-hidden='true' size={16} strokeWidth={1.5} />
        </button>
      </Tooltip>
      <h2 className='min-w-0 truncate text-body font-medium text-foreground'>
        {title}
      </h2>
    </div>
  );
}
