import { Tooltip } from '@repo/ui-kit/overlays';
import type { Ref } from 'react';
import { SelectPoint3d } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { edgeFadeMask } from '@/shared/styles/edgeFadeMask';
import type { FieldTokenBinding } from './useFieldTokenBinding';

const BACKGROUND_FADE_SIZE = '2px';
const LEADING_FADE_MASK = edgeFadeMask('to right', BACKGROUND_FADE_SIZE, '0px');
const TRAILING_FADE_MASK = edgeFadeMask(
  'to right',
  '0px',
  BACKGROUND_FADE_SIZE,
);

export type FieldTokenTriggerSurface = 'field' | 'panel';

const SURFACE_BACKGROUND: Record<FieldTokenTriggerSurface, string> = {
  field:
    'linear-gradient(var(--panel-input-bg), var(--panel-input-bg)), linear-gradient(var(--panel-bg), var(--panel-bg)), var(--app-surface-bg)',
  panel:
    'linear-gradient(var(--panel-bg), var(--panel-bg)), var(--app-surface-bg)',
};

/**
 * Where the trigger sits. The absolute placements reserve no layout width, so
 * showing or hiding the trigger never moves the field's value.
 *
 * - `value-start`: over the left edge of a right-aligned value cell (the cell
 *   must be `relative`), i.e. just right of the field's label.
 * - `after`: just right of a leading element (the element must be `relative`).
 * - `end`: over the right end of a pill the trigger shares (the pill's wrapper
 *   must be `relative`); the caller adds the right inset its pill needs, e.g.
 *   clearing a select's chevron.
 * - `inline`: an ordinary flex item, for a slot the layout already reserves.
 */
export type FieldTokenTriggerPlacement =
  | 'value-start'
  | 'after'
  | 'end'
  | 'inline';

const PLACEMENT_CLASS: Record<FieldTokenTriggerPlacement, string> = {
  'value-start': 'absolute left-0 top-1/2 z-10 -translate-y-1/2',
  after: 'absolute left-full top-1/2 z-10 ml-1 -translate-y-1/2',
  end: 'absolute top-1/2 z-10 -translate-y-1/2',
  inline: 'relative',
};

interface FieldTokenTriggerProps {
  readonly binding: FieldTokenBinding;
  /** The binding's `triggerRef`: where its create editor returns focus. */
  readonly triggerRef: Ref<HTMLButtonElement>;
  /** The property's name, as the readout `Token binding: <field>` says it. */
  readonly fieldLabel: string;
  /**
   * Always shown, because nothing else in the field stands for the binding (a
   * part of a composite style, a select). Otherwise the trigger is revealed by
   * hovering the enclosing `group/field`, or by its own keyboard focus.
   */
  readonly pinned?: boolean;
  readonly placement?: FieldTokenTriggerPlacement;
  /** Where the picker hangs; defaults to the trigger itself. */
  readonly anchor?: () => DOMRect;
  /** Match the field beneath the trigger, or the panel behind a standalone label. */
  readonly surface?: FieldTokenTriggerSurface;
  readonly className?: string;
}

/**
 * A field's Token binding control: a small glyph button beside the field's
 * label, never the label itself — the label stays the field's scrub handle.
 *
 * It is also the field's binding readout (`Token binding: <field>`, valued
 * with the bound path or `unbound`) whenever no pill stands in for it. While
 * the enclosing field's input has focus the trigger is hidden, so it can never
 * sit over a value being typed.
 */
export function FieldTokenTrigger({
  binding,
  triggerRef,
  fieldLabel,
  pinned = false,
  placement = 'value-start',
  anchor,
  surface = 'field',
  className,
}: FieldTokenTriggerProps) {
  const bound = binding.boundPath;
  const fadeAtStart = placement === 'end';
  const backgroundMask = fadeAtStart ? LEADING_FADE_MASK : TRAILING_FADE_MASK;
  return (
    <Tooltip
      description={
        bound === null
          ? 'Bind token'
          : binding.fromComposite
            ? `From style ${bound}`
            : bound
      }
    >
      <button
        ref={triggerRef}
        type='button'
        aria-label={`Token binding: ${fieldLabel}`}
        value={bound ?? 'unbound'}
        onClick={(event) =>
          binding.openPicker(
            anchor?.() ?? event.currentTarget.getBoundingClientRect(),
          )
        }
        className={cn(
          PLACEMENT_CLASS[placement],
          'flex size-4 shrink-0 items-center justify-center rounded-sm outline-none transition-opacity duration-150',
          'text-app-label-muted hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-foreground/30',
          pinned ? 'opacity-100' : 'opacity-0 group-hover/field:opacity-100',
          'group-has-[input:focus]/field:invisible',
          className,
        )}
      >
        <span
          aria-hidden='true'
          className={cn(
            'pointer-events-none absolute inset-y-0 rounded-sm',
            fadeAtStart ? '-left-px right-0' : 'left-0 -right-px',
          )}
          style={{
            background: SURFACE_BACKGROUND[surface],
            maskImage: backgroundMask,
            WebkitMaskImage: backgroundMask,
          }}
        />
        <SelectPoint3d
          aria-hidden='true'
          size={12}
          strokeWidth={1.5}
          className='relative'
        />
      </button>
    </Tooltip>
  );
}
