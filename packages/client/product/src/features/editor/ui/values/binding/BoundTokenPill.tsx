import { SelectPoint3d, X } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { useNodeHasUnresolvedBinding } from '@/features/editor/core/tokens';
import { UNRESOLVED_EDGE_STYLE } from '@/features/tokens/panel/list/PillPreviewParts';
import { getLeafName } from '@/features/tokens/shared/domain/pathUtils';

export interface BoundTokenPillProps {
  readonly path: string;
  /** Accessible name of the pill itself; clicking it opens the picker. */
  readonly openLabel: string;
  /** Set when the pill IS the field's binding readout (it then carries the path). */
  readonly openValue?: string;
  readonly detachLabel: string;
  /** The Token glyph before the leaf name; on unless a caller shows it elsewhere. */
  readonly showGlyph?: boolean;
  readonly onOpen: (anchor: DOMRect) => void;
  readonly onDetach: () => void;
  readonly className?: string;
}

/**
 * The bound Token in a field's value area (spec §5.2): glyph + leaf name in
 * the List pill's visual family; ✕ detaches. The ✕ slot is always laid out and
 * only its visibility changes, so hovering the pill moves nothing. At h-5 it
 * sits inside an h-7 field without changing the field's size.
 */
export function BoundTokenPill({
  path,
  openLabel,
  openValue,
  detachLabel,
  showGlyph = true,
  onOpen,
  onDetach,
  className,
}: BoundTokenPillProps) {
  const unresolved = useNodeHasUnresolvedBinding(path);
  return (
    <span
      className={cn(
        'group/pill inline-flex h-5 min-w-0 max-w-full items-center rounded-md bg-[var(--surface-hover)] text-label font-medium',
        // One text colour only: `cn` does not merge, and in CSS order
        // `text-foreground` would override `text-danger`.
        unresolved ? 'text-danger' : 'text-foreground',
        className,
      )}
      style={unresolved ? UNRESOLVED_EDGE_STYLE : undefined}
    >
      <button
        type='button'
        aria-label={openLabel}
        value={openValue}
        title={unresolved ? `${path} — unresolved` : path}
        onClick={(event) => onOpen(event.currentTarget.getBoundingClientRect())}
        className='flex h-full min-w-0 items-center gap-1 rounded-[inherit] pl-1.5 pr-0.5 outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
      >
        {showGlyph ? (
          <SelectPoint3d aria-hidden='true' size={11} strokeWidth={1.5} className='shrink-0' />
        ) : null}
        <span className='truncate'>{getLeafName(path)}</span>
        {unresolved ? (
          <span aria-hidden='true' className='shrink-0 text-caption'>
            ?
          </span>
        ) : null}
      </button>
      <button
        type='button'
        aria-label={detachLabel}
        onClick={onDetach}
        className='invisible flex h-full w-4 shrink-0 items-center justify-center rounded-[inherit] opacity-70 outline-none hover:opacity-100 focus-visible:visible group-hover/pill:visible'
      >
        <X aria-hidden='true' size={10} strokeWidth={1.5} />
      </button>
    </span>
  );
}
