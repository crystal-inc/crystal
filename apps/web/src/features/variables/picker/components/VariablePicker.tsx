import { useCallback, useRef, type ReactNode } from 'react';
import { useKeyDown } from '@repo/shared/react';
import { createPortal } from 'react-dom';
import { Search } from 'lucide-react';
import type { BindingTarget, VariableType } from '@repo/engine/variables';
import { usePickerFilter } from '../hooks/usePickerFilter';
import { PickerVariableList } from './PickerVariableList';

interface VariablePickerProps {
  target: BindingTarget;
  anchorRect: DOMRect;
  currentBinding?: string;
  onBind: (variable: { name: string; type: VariableType }) => void;
  onDetach: () => void;
  onClose: () => void;
  /**
   * Extra controls rendered below the variable list (e.g. the structured
   * color-modifier editor for a bound color). Only the caller knows whether
   * the target carries advanced post-processing, so it's a slot.
   */
  advanced?: ReactNode;
}

export function VariablePicker({
  target,
  anchorRect,
  currentBinding,
  onBind,
  onDetach,
  onClose,
  advanced,
}: VariablePickerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { groups, search, setSearch } = usePickerFilter(target);

  useKeyDown(useCallback((e: KeyboardEvent) => {
    if (e.key === 'Escape') onClose();
  }, [onClose]));

  const left = Math.max(8, anchorRect.left - 240 - 12);
  const top = Math.max(8, Math.min(anchorRect.top, window.innerHeight - 300));

  return createPortal(
    <>
      {/* Invisible overlay to catch outside clicks */}
      <div className="fixed inset-0 z-[999]" onPointerDown={onClose} />

      <div
        ref={ref}
        className="fixed z-[1000] w-[240px] rounded-lg overflow-hidden"
        style={{
          left,
          top,
          background: 'var(--panel-bg)',
          border: '1px solid var(--panel-border)',
          boxShadow: 'var(--panel-shadow)',
          backdropFilter: 'blur(20px)',
        }}
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* Search */}
        <div className="flex items-center gap-2 px-3 py-2 border-b border-[var(--panel-separator)]">
          <Search size={12} className="text-[var(--foreground-muted)] shrink-0" />
          <input
            className="flex-1 bg-transparent text-[11px] text-[var(--foreground)] outline-none placeholder:text-[var(--foreground-muted)]"
            placeholder="Search..."
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        {/* Variable list */}
        <PickerVariableList groups={groups} onSelect={onBind} />

        {/* Advanced controls (e.g. color modifier on a bound color) */}
        {advanced && (
          <div className="px-3 py-2 border-t border-[var(--panel-separator)]">
            {advanced}
          </div>
        )}

        {/* Detach button */}
        {currentBinding && (
          <button
            type="button"
            className="w-full px-3 py-2 text-left text-[11px] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors border-t border-[var(--panel-separator)]"
            onClick={onDetach}
          >
            Detach variable
          </button>
        )}
      </div>
    </>,
    document.body,
  );
}
