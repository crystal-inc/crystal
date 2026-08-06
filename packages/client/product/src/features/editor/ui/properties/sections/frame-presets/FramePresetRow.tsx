import type { JSX } from 'react';
import type { FramePreset } from '@repo/engine/nodes';
import { AspectPreview } from '@repo/ui-kit/graphics/AspectPreview';
import { X } from '@repo/ui-kit/icons';
import { createPresetFrameFromViewport } from '@/features/editor/core/operations/interactive/createPresetFrameFromViewport';

interface FramePresetRowProps {
  preset: FramePreset;
  /** Renders a remove affordance in the row's right gutter. User-defined
   *  sizes pass this; built-in ones never do. */
  onRemove?: () => void;
}

/**
 * One clickable size in the "Create Frame" list.
 *
 * The clickable area is a `<button>` NESTED IN a wrapper div rather than the
 * row itself, because the remove affordance is also a button and a button
 * cannot contain another button. The wrapper owns the hover background so both
 * children share it.
 *
 * The accessible name is the natural content — "iPhone 16 393 × 852" — so a
 * screen reader announces the size along with the name. The `{' '}` between the
 * two spans is what puts the space in that name: accessible-name computation
 * concatenates inline children without a separator, so without it the name
 * reads "iPhone 16393 × 852". A whitespace-only text node is not rendered as a
 * flex item, so it costs nothing visually.
 */
export function FramePresetRow({
  preset,
  onRemove,
}: FramePresetRowProps): JSX.Element {
  return (
    <div className='group flex h-7 w-full items-center rounded-md px-3 transition-colors hover:bg-surface-hover'>
      <button
        type='button'
        onClick={() => void createPresetFrameFromViewport(preset)}
        className='flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left'
      >
        <AspectPreview width={preset.width} height={preset.height} />
        <span className='min-w-0 flex-1 truncate text-label text-foreground'>
          {preset.name}
        </span>{' '}
        <span className='shrink-0 text-label text-app-label-muted'>
          {preset.width} × {preset.height}
        </span>
      </button>
      {onRemove && (
        <button
          type='button'
          onClick={onRemove}
          aria-label={`Remove ${preset.name}`}
          className='ml-1.5 flex size-4 shrink-0 cursor-pointer items-center justify-center rounded text-app-label-muted opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:text-foreground'
        >
          <X size={10} />
        </button>
      )}
    </div>
  );
}
