import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { LoadingStatus } from '@/shared/components/LoadingStatus';
import type { MoveWorkspaceDestination } from './destinations';

interface DestinationListProps {
  destinations: readonly MoveWorkspaceDestination[];
  disabled: boolean;
  loadError: boolean;
  loading: boolean;
  moveError: boolean;
  selectedKey: string | null;
  onRetry(): void;
  onSelect(key: string): void;
}

export function DestinationList({
  destinations,
  disabled,
  loadError,
  loading,
  moveError,
  selectedKey,
  onRetry,
  onSelect,
}: DestinationListProps) {
  return (
    <fieldset
      disabled={disabled}
      className='-mx-2 flex max-h-72 flex-col gap-px overflow-y-auto'
    >
      <legend className='sr-only'>Destination</legend>
      {loading ? (
        <LoadingStatus label='Loading destinations' />
      ) : loadError ? (
        <InlineNotice
          appearance='surface'
          severity='error'
          action={{ label: 'Retry', onClick: onRetry }}
        >
          Couldn&apos;t load destinations.
        </InlineNotice>
      ) : destinations.length === 0 ? (
        <p className='px-2 text-[13px] leading-5 text-[var(--dashboard-text-tertiary)]'>
          No other destinations are available.
        </p>
      ) : (
        destinations.map((destination) => (
          <label
            key={destination.key}
            className='flex cursor-pointer items-center gap-2.5 rounded-[8px] px-2 py-1.5 text-[13px] leading-5 text-[var(--dashboard-text)] transition-colors hover:bg-[var(--dashboard-hover)] has-focus-visible:ring-2 has-focus-visible:ring-foreground/30 has-focus-visible:ring-inset has-checked:bg-[var(--dashboard-control)]'
          >
            <input
              type='radio'
              // The row it stands in shows the focus.
              className='outline-none'
              name='workspace-destination'
              value={destination.key}
              aria-label={`${destination.label}, ${destination.description}`}
              checked={destination.key === selectedKey}
              onChange={() => onSelect(destination.key)}
            />
            <span className='flex min-w-0 flex-col'>
              <span className='truncate'>{destination.label}</span>
              <span className='truncate text-[12px] leading-4 text-[var(--dashboard-text-tertiary)]'>
                {destination.description}
              </span>
            </span>
          </label>
        ))
      )}
      {moveError ? (
        <InlineNotice appearance='surface' severity='error' className='mt-2'>
          Couldn&apos;t move file. Try again.
        </InlineNotice>
      ) : null}
    </fieldset>
  );
}
