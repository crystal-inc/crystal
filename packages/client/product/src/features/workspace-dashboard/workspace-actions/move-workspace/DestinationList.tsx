import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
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
      className='flex max-h-72 flex-col gap-1 overflow-y-auto px-5 py-4'
    >
      <legend className='mb-2 text-label text-foreground-muted'>
        Destination
      </legend>
      {loading ? (
        <InlineNotice appearance='plain' severity='info'>
          Loading destinations…
        </InlineNotice>
      ) : loadError ? (
        <InlineNotice
          appearance='surface'
          severity='error'
          action={{ label: 'Retry', onClick: onRetry }}
        >
          Couldn&apos;t load destinations.
        </InlineNotice>
      ) : destinations.length === 0 ? (
        <p className='text-section-label text-foreground-muted'>
          No other destinations are available.
        </p>
      ) : (
        destinations.map((destination) => (
          <label
            key={destination.key}
            className='flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-title text-foreground hover:bg-surface-hover'
          >
            <input
              type='radio'
              name='workspace-destination'
              value={destination.key}
              aria-label={`${destination.label}, ${destination.description}`}
              checked={destination.key === selectedKey}
              onChange={() => onSelect(destination.key)}
            />
            <span className='flex min-w-0 flex-col'>
              <span className='truncate'>{destination.label}</span>
              <span className='truncate text-section-label text-foreground-muted'>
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
