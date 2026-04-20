import { useState, useMemo } from 'react';
import { Plus } from 'lucide-react';
import type { Variable, VariableType } from '@repo/engine/variables';
import { useVariableSet } from '../../shared/hooks';
import { useUsageIndex } from '../../shared/hooks/useUsageCount';
import { VARIABLE_TYPE_ORDER, VARIABLE_TYPE_LABELS } from '../../shared/constants';
import { VariableGroupHeader } from './VariableGroupHeader';
import { VariableRow } from '../../shared/components/VariableRow';

interface VariableListProps {
  setId: string | null;
  onEditVariable?: (path: string) => void;
  onCreateVariable?: (type: VariableType) => void;
  onRenameVariable?: (path: string) => void;
  onDeleteVariable?: (path: string) => void;
  onRenameGroup?: (prefix: string) => void;
  onDuplicateGroup?: (prefix: string) => void;
  onDeleteGroup?: (prefix: string) => void;
  searchQuery?: string;
  /** When true, only zero-usage variables are shown. */
  onlyUnused?: boolean;
}

export function VariableList({
  setId,
  onEditVariable,
  onCreateVariable,
  onRenameVariable,
  onDeleteVariable,
  onRenameGroup,
  onDuplicateGroup,
  onDeleteGroup,
  searchQuery = '',
  onlyUnused = false,
}: VariableListProps) {
  const set = useVariableSet(setId ?? '');
  const usageIndex = useUsageIndex();
  const [collapsedTypes, setCollapsedTypes] = useState<Set<string>>(() => new Set());
  const [showEmpty, setShowEmpty] = useState(false);

  const lowerQuery = searchQuery.toLowerCase();

  const groupedVariables = useMemo(() => {
    if (!set) return new Map<VariableType, [string, Variable][]>();

    const groups = new Map<VariableType, [string, Variable][]>();
    for (const [path, variable] of Object.entries(set.variables)) {
      if (lowerQuery && !path.toLowerCase().includes(lowerQuery)) continue;
      if (onlyUnused && (usageIndex.get(path)?.total ?? 0) > 0) continue;
      const existing = groups.get(variable.type);
      if (existing) {
        existing.push([path, variable]);
      } else {
        groups.set(variable.type, [[path, variable]]);
      }
    }
    return groups;
  }, [set, lowerQuery, onlyUnused, usageIndex]);

  if (!setId || !set) {
    return (
      <div className="flex items-center justify-center flex-1 text-[11px] text-[var(--foreground-muted)]">
        No variable sets
      </div>
    );
  }

  // Non-empty sections first, then empty ones — matches Tokens Studio's ordering.
  const nonEmptyTypes = VARIABLE_TYPE_ORDER.filter((t) => groupedVariables.has(t));
  const emptyTypes = VARIABLE_TYPE_ORDER.filter((t) => !groupedVariables.has(t));
  const orderedTypes = nonEmptyTypes;

  const toggleType = (type: string, altKey: boolean) => {
    // Alt+click toggles ALL sections at once (Tokens Studio convention).
    if (altKey) {
      setCollapsedTypes((prev) => {
        const visible = showEmpty ? VARIABLE_TYPE_ORDER : nonEmptyTypes;
        const anyExpanded = visible.some((t) => !prev.has(t));
        return anyExpanded ? new Set(visible) : new Set();
      });
      return;
    }
    setCollapsedTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) {
        next.delete(type);
      } else {
        next.add(type);
      }
      return next;
    });
  };

  if (orderedTypes.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-2">
        <span className="text-[11px] text-[var(--foreground-muted)]">No variables in this set</span>
        <button
          type="button"
          onClick={() => onCreateVariable?.('color')}
          className="flex items-center gap-1 px-3 py-1.5 text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
        >
          <Plus size={12} />
          Add Variable
        </button>
      </div>
    );
  }

  const visibleTypes = showEmpty ? [...orderedTypes, ...emptyTypes] : orderedTypes;

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto">
        {visibleTypes.map((type) => {
          const entries = groupedVariables.get(type) ?? [];
          const collapsed = collapsedTypes.has(type);

          return (
            <div key={type}>
              <VariableGroupHeader
                label={VARIABLE_TYPE_LABELS[type]}
                count={entries.length}
                collapsed={collapsed}
                onToggle={(e) => toggleType(type, e.altKey)}
                onAdd={() => onCreateVariable?.(type)}
              />
              {!collapsed && entries.length > 0 && (
                <div className="flex flex-wrap gap-2 p-4">
                  {entries.map(([path, variable]) => (
                    <VariableRow
                      key={path}
                      path={path}
                      variable={variable}
                      onClick={() => onEditVariable?.(path)}
                      withContextMenu
                      onRename={onRenameVariable}
                      onDelete={onDeleteVariable}
                      onRenameGroup={onRenameGroup}
                      onDuplicateGroup={onDuplicateGroup}
                      onDeleteGroup={onDeleteGroup}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between px-3 py-2 border-t border-[var(--panel-separator)]">
        <button
          type="button"
          onClick={() => onCreateVariable?.('color')}
          className="flex items-center gap-1 px-2 py-1 text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
        >
          <Plus size={12} />
          Add Variable
        </button>
        <button
          type="button"
          onClick={() => setShowEmpty((v) => !v)}
          className="px-2 py-1 text-[10px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] rounded-md transition-colors"
        >
          {showEmpty ? 'Hide empty groups' : 'Show empty groups'}
        </button>
      </div>
    </div>
  );
}
