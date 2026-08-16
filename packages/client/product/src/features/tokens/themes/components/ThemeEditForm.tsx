import { useMemo, useState } from 'react';
import type { Theme, ThemeSetConfig } from '@repo/engine/tokens';
import { useOrderedSets } from '@/features/editor/core/tokens';
import { STATUS_CYCLE, STATUS_ICON } from '../../shared/constants';
import { buildSetsTree } from '../../shared/setsTree';

interface ThemeEditFormProps {
  theme?: Theme;
  /** The name of the Theme Group that owns `theme`, resolved from its id. */
  themeGroupName?: string;
  defaultGroupName?: string;
  existingGroupNames: string[];
  coverage?: Map<string, { covered: number; total: number }>;
  onSave: (name: string, groupName: string, selectedSets: ThemeSetConfig[]) => void;
  onCancel: () => void;
}

const INDENT_BASE = 4;
const INDENT_STEP = 12;

export function ThemeEditForm({ theme, themeGroupName, defaultGroupName, existingGroupNames, coverage, onSave, onCancel }: ThemeEditFormProps) {
  const orderedSets = useOrderedSets();

  const [name, setName] = useState(theme?.name ?? '');
  const [groupName, setGroupName] = useState(
    themeGroupName ?? defaultGroupName ?? '',
  );
  // Status-per-set map seeded from the theme being edited. Sets missing from
  // the theme (created after the theme, or never configured) default to
  // 'disabled' on read. This keeps the edit form current with the live set
  // list instead of frozen at theme-creation time.
  const [statuses, setStatuses] = useState<Map<string, ThemeSetConfig['status']>>(() => {
    const map = new Map<string, ThemeSetConfig['status']>();
    if (theme) {
      for (const cfg of theme.sets) map.set(cfg.setId, cfg.status);
    }
    return map;
  });

  const tree = useMemo(
    () => buildSetsTree(orderedSets.map((s) => ({ id: s.id, name: s.name }))),
    [orderedSets],
  );

  function cycleStatus(setId: string) {
    setStatuses((prev) => {
      const next = new Map(prev);
      const current = next.get(setId) ?? 'disabled';
      const idx = STATUS_CYCLE.indexOf(current);
      next.set(setId, STATUS_CYCLE[(idx + 1) % STATUS_CYCLE.length]!);
      return next;
    });
  }

  function handleSubmit() {
    if (!name.trim() || !groupName.trim()) return;
    const selectedSets: ThemeSetConfig[] = orderedSets.map((s) => ({
      setId: s.id,
      status: statuses.get(s.id) ?? 'disabled',
    }));
    onSave(name, groupName, selectedSets);
  }

  const datalistId = 'theme-group-names';

  return (
    <div className="border-t border-[var(--panel-separator)] px-4 py-3 flex flex-col gap-3">
      {/* Collection + Name row */}
      <div className="flex gap-2">
        <fieldset className="flex flex-col gap-1 flex-1">
          {/* The label WRAPS its input so the control has an accessible name —
              a bare sibling <label> names nothing. */}
          <label className="flex flex-col gap-1">
            <span className="text-label text-[var(--foreground-muted)]">Theme Group</span>
            <input
              className="h-7 w-full px-2 rounded-md text-label bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="e.g. Color"
              list={datalistId}
              autoFocus
            />
          </label>
          <datalist id={datalistId}>
            {existingGroupNames.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </fieldset>
        <fieldset className="flex flex-col gap-1 flex-1">
          <label className="flex flex-col gap-1">
            <span className="text-label text-[var(--foreground-muted)]">Theme name</span>
            <input
              className="h-7 w-full px-2 rounded-md text-label bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Light"
            />
          </label>
        </fieldset>
      </div>

      {/* Set toggles (tree-rendered to match sidebar grouping) */}
      <div className="flex flex-col gap-0.5">
        <span className="text-label text-[var(--foreground-muted)] mb-1">Sets</span>
        {tree.map((node) => {
          if (node.kind === 'folder') {
            return (
              <div
                key={`folder:${node.path}`}
                style={{ paddingLeft: INDENT_BASE + INDENT_STEP * node.level }}
                className="h-6 flex items-center text-label text-[var(--foreground-muted)]"
              >
                {node.label}
              </div>
            );
          }
          const status = statuses.get(node.setId) ?? 'disabled';
          return (
            <button
              key={node.setId}
              type="button"
              style={{ paddingLeft: INDENT_BASE + INDENT_STEP * node.level }}
              className="flex items-center gap-2 h-6 pr-2 rounded text-label text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
              onClick={() => cycleStatus(node.setId)}
            >
              <span className="w-4 text-center">{STATUS_ICON[status]}</span>
              <span className="truncate">{node.label}</span>
              {(() => {
                const cov = coverage?.get(node.setId);
                if (!cov || cov.covered >= cov.total) return null;
                return (
                  <span className="text-caption text-[var(--foreground-muted)] ml-auto">
                    {cov.covered}/{cov.total}
                  </span>
                );
              })()}
            </button>
          );
        })}
        {tree.length === 0 && (
          <span className="text-label text-[var(--foreground-muted)] px-1">No sets available</span>
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          className="h-7 px-3 rounded-md text-label text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="h-7 px-3 rounded-md text-label bg-[var(--foreground)] text-[var(--panel-bg)] font-medium transition-colors"
          onClick={handleSubmit}
          disabled={!name.trim() || !groupName.trim()}
        >
          Save
        </button>
      </div>
    </div>
  );
}
