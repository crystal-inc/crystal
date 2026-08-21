import { ChevronDown, ChevronRight } from '@repo/ui-kit/icons';
import { setRowIndent } from './tokenRowIndent';

interface TokenSetFolderRowProps {
  label: string;
  level: number;
  collapsed: boolean;
  onToggle: () => void;
}

/**
 * A `/`-derived folder in the Token Sets list.
 *
 * A folder is not a Set — it has no status, no order and nothing to drag — so
 * it is a plain disclosure row rather than a variant of `SetRow`. Rendered by
 * `TokenSetList`, so every consumer derives the folder tree the same way.
 */
export function TokenSetFolderRow({
  label,
  level,
  collapsed,
  onToggle,
}: TokenSetFolderRowProps) {
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  return (
    <button
      type='button'
      onClick={onToggle}
      style={{ paddingLeft: setRowIndent(level) }}
      className='flex w-full cursor-pointer items-center gap-1.5 rounded-md py-1 pr-2 text-left text-section-label text-app-menu transition-colors hover:bg-app-control-hover hover:text-foreground'
    >
      <span className='truncate flex-1 text-left'>{label}</span>
      <Chevron
        aria-hidden='true'
        size={14}
        className='shrink-0 text-foreground-subtle'
      />
    </button>
  );
}
