import { ChevronDown, ChevronRight } from '@repo/ui-kit/icons';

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
 * `TokenSetList`, which is itself what the basic panel and the advanced manager
 * share, so one folder tree cannot read two ways.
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
      style={{ paddingLeft: 8 + 5 * level }}
      className='flex items-center gap-1.5 w-full pr-2 py-1 text-label text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] rounded-md transition-colors'
    >
      <Chevron size={10} />
      <span className='truncate flex-1 text-left'>{label}</span>
    </button>
  );
}
