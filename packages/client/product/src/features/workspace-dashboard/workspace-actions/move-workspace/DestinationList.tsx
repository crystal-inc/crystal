import { Button } from '@repo/ui-kit/buttons/Button';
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
        <p role='status' className='text-section-label text-foreground-muted'>
          Loading destinations…
        </p>
      ) : loadError ? (
        <div className='flex items-center justify-between gap-3'>
          <p role='alert' className='text-section-label text-foreground-muted'>
            Couldn&apos;t load destinations.
          </p>
          <Button type='button' onClick={onRetry}>
            Retry
          </Button>
        </div>
      ) : destinations.length === 0 ? (
        <p className='text-section-label text-foreground-muted'>
          No other destinations are available.
        </p>
      ) : (
        destinations.map((destination) => (
          <label
            key={destination.key}
            className='flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-title text-foreground hover:bg-surface-hover'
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
        <p
          role='alert'
          className='mt-2 text-section-label text-foreground-muted'
        >
          Couldn&apos;t move workspace. Try again.
        </p>
      ) : null}
    </fieldset>
  );
}
