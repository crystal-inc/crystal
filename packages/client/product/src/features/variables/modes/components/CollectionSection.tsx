import { ChevronDown, ChevronRight, Plus, Trash2 } from '@repo/ui-kit/icons';
import type { VariableMode, VariableCollection } from '@repo/engine/variables';

interface CollectionSectionProps {
  collection: VariableCollection;
  modes: ReadonlyMap<string, VariableMode>;
  collapsed: boolean;
  onToggle: () => void;
  onAddMode: () => void;
  onEditMode: (modeId: string) => void;
  onDeleteMode: (modeId: string) => void;
}

export function CollectionSection({
  collection,
  modes,
  collapsed,
  onToggle,
  onAddMode,
  onEditMode,
  onDeleteMode,
}: CollectionSectionProps) {
  return (
    <div className="mb-2">
      <div className="flex items-center justify-between h-7">
        <button
          type="button"
          className="flex items-center gap-1 text-label font-medium text-[var(--foreground)] hover:text-[var(--foreground-muted)] transition-colors"
          onClick={onToggle}
        >
          {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          {collection.name}
        </button>
        <button
          type="button"
          className="p-1 rounded-md hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)] transition-colors"
          onClick={onAddMode}
          title="Add mode to collection"
        >
          <Plus size={12} />
        </button>
      </div>
      {!collapsed &&
        collection.modeIds.map((modeId) => {
          const mode = modes.get(modeId);
          if (!mode) return null;
          return (
            <div
              key={modeId}
              className="flex items-center justify-between h-7 pl-5 pr-1 rounded-md hover:bg-[var(--surface-hover)] group"
            >
              <span className="text-label text-[var(--foreground)]">{mode.name}</span>
              <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                <button
                  type="button"
                  className="px-2 h-5 rounded-sm text-caption text-[var(--foreground-muted)] hover:bg-[var(--panel-input-bg)] transition-colors"
                  onClick={() => onEditMode(modeId)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="p-0.5 rounded-sm text-[var(--foreground-muted)] hover:text-red-400 transition-colors"
                  onClick={() => onDeleteMode(modeId)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
          );
        })}
    </div>
  );
}
