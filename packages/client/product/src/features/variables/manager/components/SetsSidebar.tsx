import { useMemo } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Plus } from '@repo/ui-kit/icons';
import { useVariableSets } from '@/features/editor/core/variables';
import { TokenSetList } from '../../shared/components/TokenSetList';
import { TokenSetRowMenu } from '../../shared/components/TokenSetRowMenu';
import { useCreateTokenSet } from '../../shared/hooks';

interface SetsSidebarProps {
  activeSetId: string | null;
  onActiveSetChange: (id: string | null) => void;
  /** When provided, only show matching sets. Map<setId, matchCount>. Undefined = show all. */
  searchMatches?: Map<string, number>;
}

export function SetsSidebar({
  activeSetId,
  onActiveSetChange,
  searchMatches,
}: SetsSidebarProps) {
  const sets = useVariableSets();
  const createSet = useCreateTokenSet(onActiveSetChange);

  // The list — cascade order, folder tree, drag reorder, selection, rename and
  // the status control — and the row's menu are both shared with the basic
  // panel, so the two surfaces cannot render the same document, or offer
  // different commands over it, two ways. Only this sidebar's chrome is local.
  const visibleSetIds = useMemo(
    () => (searchMatches ? new Set(searchMatches.keys()) : undefined),
    [searchMatches],
  );

  // Auto-select first set on initial mount only
  useMountEffect(() => {
    if (activeSetId) return;
    const firstId = sets.keys().next().value;
    if (firstId) onActiveSetChange(firstId);
  });

  return (
    <div
      className='flex flex-col w-[180px] rounded-lg overflow-hidden border border-[var(--panel-separator)]'
      style={{ background: 'var(--app-surface-bg)' }}
    >
      {/* Sidebar header — mirrors the right-panel `Section` pattern: label
       *  on the left, `+` action on the right, hairline below. */}
      <div className='flex items-center justify-between px-3 py-2 border-b border-[var(--panel-separator)] shrink-0'>
        <span className='text-section-label font-semibold text-[var(--foreground-secondary)]'>
          Sets
        </span>
        <button
          type='button'
          onClick={createSet.open}
          aria-label='Add set'
          className='flex items-center justify-center w-5 h-5 rounded-md cursor-pointer text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors'
        >
          <Plus size={14} />
        </button>
      </div>

      <div className='flex-1 overflow-y-auto p-2 flex flex-col gap-0.5'>
        <TokenSetList
          activeSetId={activeSetId}
          onSelectSet={onActiveSetChange}
          onActiveSetDeleted={(remaining) =>
            onActiveSetChange(remaining[0] ?? null)
          }
          visibleSetIds={visibleSetIds}
          badge={(setId) =>
            searchMatches ? String(searchMatches.get(setId) ?? 0) : undefined
          }
          // The row menu wraps only the NAME button: a ContextMenu nested
          // inside another one's trigger is read as a submenu and never opens,
          // which would make the status control's own "Reference only" entry
          // unreachable here.
          renderRowMenu={(context, nameButton) => (
            <TokenSetRowMenu
              context={context}
              onDuplicated={onActiveSetChange}
            >
              {nameButton}
            </TokenSetRowMenu>
          )}
        />
      </div>

      {createSet.dialog}
    </div>
  );
}
