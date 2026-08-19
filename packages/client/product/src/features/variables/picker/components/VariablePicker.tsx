import { Search } from '@repo/ui-kit/icons';
import { FloatingPortal, useOverlay } from '@repo/ui-kit/overlays';
import type { BindingTarget, VariableType } from '@repo/engine/variables';
import { VARIABLE_PICKER_Z_INDEX } from '@/shared/overlays/stacking';
import { usePickerFilter } from '../hooks/usePickerFilter';
import { PickerVariableList } from './PickerVariableList';

interface VariablePickerProps {
  target: BindingTarget;
  anchorRect: DOMRect;
  currentBinding?: string;
  onBind: (variable: { name: string; type: VariableType }) => void;
  onDetach: () => void;
  onClose: () => void;
}

export function VariablePicker({
  target,
  anchorRect,
  currentBinding,
  onBind,
  onDetach,
  onClose,
}: VariablePickerProps) {
  const { groups, search, setSearch } = usePickerFilter(target);

  const { setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open: true,
    onOpenChange: (o) => {
      if (!o) onClose();
    },
    anchor: anchorRect,
    placement: 'bottom-start',
    role: 'menu',
  });

  return (
    <FloatingPortal>
      <div
        ref={setFloating}
        className='w-[240px] rounded-xl overflow-hidden'
        style={{
          ...floatingStyles,
          zIndex: VARIABLE_PICKER_Z_INDEX,
          background: 'var(--panel-bg)',
          border: '1px solid var(--panel-border)',
          boxShadow: 'var(--panel-shadow)',
          backdropFilter: 'blur(20px)',
        }}
        {...getFloatingProps()}
      >
        {/* Search */}
        <div className='flex items-center gap-2 border-b border-[var(--panel-separator)] px-3 py-2 focus-within:ring-1 focus-within:ring-primary'>
          <Search
            aria-hidden='true'
            size={12}
            className='text-[var(--foreground-muted)] shrink-0'
          />
          <input
            type='search'
            name='variable-picker-search'
            aria-label='Search variables'
            autoComplete='off'
            className='flex-1 bg-transparent text-label text-[var(--foreground)] outline-none placeholder:text-[var(--foreground-muted)]'
            placeholder='Search…'
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {/* Variable list */}
        <PickerVariableList groups={groups} onSelect={onBind} />

        {/* Detach button */}
        {currentBinding && (
          <button
            type='button'
            className='w-full px-3 py-2 text-left text-label text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors border-t border-[var(--panel-separator)]'
            onClick={onDetach}
          >
            Detach variable
          </button>
        )}
      </div>
    </FloatingPortal>
  );
}
