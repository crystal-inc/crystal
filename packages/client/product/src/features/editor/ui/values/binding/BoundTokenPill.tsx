import { Tooltip } from '@repo/ui-kit/overlays';
import type { CSSProperties, Ref } from 'react';
import { SelectPoint3d, X } from '@repo/ui-kit/icons';
import { FIELD_FILL } from '@repo/ui-kit/inputs/fieldSurface';
import { cn } from '@repo/ui-kit/utils/cn';
import { useNodeHasUnresolvedBinding } from '@/features/editor/core/tokens';
import { UNRESOLVED_EDGE_STYLE } from '@/features/tokens/panel/list/PillPreviewParts';
import { getLeafName } from '@/features/tokens/shared/domain/pathUtils';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';

/**
 * What the pill sits on. `field`: inside a value field, which paints its own
 * fill, so the pill needs a stronger tint to read. `panel`: on
 * the panel itself (a section header), where it takes the List pill's
 * `--panel-input-bg` family (spec §5.2 / §4.3).
 */
export type BoundTokenPillSurface = 'field' | 'panel';

/** The pill's own background per surface (theme variables only). */
const PILL_BACKGROUND_CLASS: Record<BoundTokenPillSurface, string> = {
  field: 'bg-[color-mix(in_srgb,var(--foreground)_8%,transparent)]',
  panel: 'bg-[var(--panel-input-bg)]',
};

/**
 * The OPAQUE colour the pill paints over its surface, as stacked layers, so the
 * detach overlay can hide the leaf text beneath it: the pill's tint, over the
 * field's own fill (field only), over `--panel-bg`.
 */
const layer = (color: string) => `linear-gradient(${color}, ${color})`;
const OVERLAY_BACKGROUND: Record<BoundTokenPillSurface, string> = {
  field: [
    layer('color-mix(in srgb, var(--foreground) 8%, transparent)'),
    layer(FIELD_FILL),
    'var(--panel-bg)',
  ].join(', '),
  panel: [layer('var(--panel-input-bg)'), 'var(--panel-bg)'].join(', '),
};

/**
 * 3rem: the 24px ✕ overlay (8px fade + 16px button) leaves at least 24px of
 * open target. Static, so hovering never changes the pill's width.
 */
const PILL_MIN_WIDTH_CLASS = 'min-w-12';

export interface BoundTokenPillProps {
  readonly path: string;
  /** Accessible name of the pill itself; clicking it opens the picker. */
  readonly openLabel: string;
  /** Set when the pill IS the field's binding readout (it then carries the path). */
  readonly openValue?: string;
  /** The open button, e.g. for an editor that returns focus to the field's binding control. */
  readonly openRef?: Ref<HTMLButtonElement>;
  readonly detachLabel: string;
  /** The Token glyph before the leaf name; on unless a caller shows it elsewhere. */
  readonly showGlyph?: boolean;
  /** Defaults to `field`. */
  readonly surface?: BoundTokenPillSurface;
  /** Width cap in CSS px; without it the pill may take its container's width. */
  readonly maxWidth?: number;
  readonly onOpen: (anchor: DOMRect) => void;
  readonly onDetach: () => void;
  readonly className?: string;
  readonly size?: 'default' | 'compact';
}

/**
 * The bound Token in a field's value area (spec §5.2): glyph + leaf name in
 * the List pill's visual family; ✕ detaches. The ✕ is an overlay at the
 * trailing edge that fades in on hover or keyboard focus. It reserves no
 * width, so the leaf never truncates for it and hovering moves nothing. At h-5
 * the pill sits inside a control-height field without changing its size.
 *
 * The ✕ takes the pointer only while it is shown (pill hovered or focused), and
 * the pill is never narrower than `PILL_MIN_WIDTH_CLASS`, so on a short leaf
 * (`lg`) the ✕ covers the trailing third, not most of the open target.
 */
export function BoundTokenPill({
  path,
  openLabel,
  openValue,
  openRef,
  detachLabel,
  showGlyph = true,
  surface = 'field',
  maxWidth,
  onOpen,
  onDetach,
  className,
  size = 'default',
}: BoundTokenPillProps) {
  const compact = size === 'compact';
  const unresolved = useNodeHasUnresolvedBinding(path);
  const style: CSSProperties = {
    ...(unresolved ? UNRESOLVED_EDGE_STYLE : undefined),
    maxWidth: maxWidth === undefined ? '100%' : `min(100%, ${maxWidth}px)`,
  };
  const overlayBackground = { background: OVERLAY_BACKGROUND[surface] };
  return (
    <span
      className={cn(
        'group/pill relative inline-flex items-center font-medium',
        compact
          ? 'h-3.5 min-w-6 rounded-[3px] text-[8px]'
          : `h-5 rounded-md text-control ${PILL_MIN_WIDTH_CLASS}`,
        PILL_BACKGROUND_CLASS[surface],
        // One text colour only: `cn` does not merge, and in CSS order
        // `text-foreground` would override `text-danger`.
        unresolved ? 'text-danger' : 'text-foreground',
        className,
      )}
      style={style}
    >
      <Tooltip description={unresolved ? `${path}: unresolved` : path}>
        <button
          ref={openRef}
          type='button'
          aria-label={openLabel}
          value={openValue}
          onClick={(event) =>
            onOpen(event.currentTarget.getBoundingClientRect())
          }
          className={cn(
            'flex h-full min-w-0 flex-1 items-center rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-foreground/30',
            compact ? 'gap-0.5 px-0.5' : 'gap-1 px-1.5',
          )}
        >
          {showGlyph && !compact ? (
            <SelectPoint3d
              aria-hidden='true'
              size={11}
              strokeWidth={1.5}
              className='shrink-0'
            />
          ) : null}
          <OverflowFadeText>{getLeafName(path)}</OverflowFadeText>
          {unresolved ? (
            <span aria-hidden='true' className='shrink-0 text-caption'>
              ?
            </span>
          ) : null}
        </button>
      </Tooltip>
      {/* Overlay, not a slot: opacity (not visibility) keeps it focusable.
          Hidden, it takes no pointer, so a click there opens the picker. */}
      <span className='pointer-events-none absolute inset-y-0 right-0 flex opacity-0 transition-opacity group-hover/pill:opacity-100 group-has-[:focus-visible]/pill:opacity-100'>
        <span
          aria-hidden='true'
          className={cn(
            '[mask-image:linear-gradient(to_right,transparent,black)]',
            compact ? 'w-1' : 'w-2',
          )}
          style={overlayBackground}
        />
        <button
          type='button'
          aria-label={detachLabel}
          onClick={onDetach}
          className={cn(
            'pointer-events-none flex h-full items-center justify-center rounded-r-md outline-none group-hover/pill:pointer-events-auto group-focus-within/pill:pointer-events-auto focus-visible:ring-2 focus-visible:ring-foreground/30',
            compact ? 'w-2' : 'w-4',
          )}
          style={overlayBackground}
        >
          <X
            aria-hidden='true'
            size={compact ? 8 : 10}
            strokeWidth={1.5}
            className='opacity-70 hover:opacity-100'
          />
        </button>
      </span>
    </span>
  );
}
