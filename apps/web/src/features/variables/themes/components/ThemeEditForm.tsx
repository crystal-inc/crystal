import { useState } from 'react';
import type { VariableTheme, ThemeSetConfig } from '@repo/engine/variables';
import { useVariableSets } from '../../shared/hooks';
import { STATUS_CYCLE, STATUS_ICON } from '../../shared/constants';

interface ThemeEditFormProps {
  theme?: VariableTheme;
  defaultGroupName?: string;
  existingGroupNames: string[];
  coverage?: Map<string, { covered: number; total: number }>;
  onSave: (name: string, groupName: string, selectedSets: ThemeSetConfig[]) => void;
  onCancel: () => void;
}

export function ThemeEditForm({ theme, defaultGroupName, existingGroupNames, coverage, onSave, onCancel }: ThemeEditFormProps) {
  const sets = useVariableSets();

  const [name, setName] = useState(theme?.name ?? '');
  const [groupName, setGroupName] = useState(theme?.group ?? defaultGroupName ?? '');
  const [selectedSets, setSelectedSets] = useState<ThemeSetConfig[]>(() => {
    if (theme) return [...theme.selectedSets];
    return [...sets.values()].map((s) => ({ setId: s.id, status: 'disabled' as const }));
  });

  function cycleStatus(setId: string) {
    setSelectedSets((prev) =>
      prev.map((cfg) => {
        if (cfg.setId !== setId) return cfg;
        const next = STATUS_CYCLE[(STATUS_CYCLE.indexOf(cfg.status) + 1) % STATUS_CYCLE.length]!;
        return { ...cfg, status: next };
      }),
    );
  }

  function handleSubmit() {
    const trimmedName = name.trim();
    const trimmedGroup = groupName.trim();
    if (!trimmedName || !trimmedGroup) return;
    onSave(trimmedName, trimmedGroup, selectedSets);
  }

  const datalistId = 'theme-group-names';

  return (
    <div className="border-t border-[var(--panel-separator)] px-4 py-3 flex flex-col gap-3">
      {/* Group + Name row */}
      <div className="flex gap-2">
        <fieldset className="flex flex-col gap-1 flex-1">
          <label className="text-[11px] text-[var(--foreground-muted)]">Group</label>
          <input
            className="h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            placeholder="e.g. Color"
            list={datalistId}
            autoFocus
          />
          <datalist id={datalistId}>
            {existingGroupNames.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </fieldset>
        <fieldset className="flex flex-col gap-1 flex-1">
          <label className="text-[11px] text-[var(--foreground-muted)]">Theme name</label>
          <input
            className="h-7 w-full px-2 rounded-md text-[11px] bg-[var(--panel-input-bg)] text-[var(--foreground)] border-none outline-none"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Light"
          />
        </fieldset>
      </div>

      {/* Set toggles */}
      <div className="flex flex-col gap-1">
        <span className="text-[11px] text-[var(--foreground-muted)]">Sets</span>
        {selectedSets.map((cfg) => {
          const setName = sets.get(cfg.setId)?.name ?? cfg.setId;
          return (
            <button
              key={cfg.setId}
              type="button"
              className="flex items-center gap-2 h-6 px-1 rounded text-[11px] text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
              onClick={() => cycleStatus(cfg.setId)}
            >
              <span className="w-4 text-center">{STATUS_ICON[cfg.status]}</span>
              <span>{setName}</span>
              {(() => {
                const cov = coverage?.get(cfg.setId);
                if (!cov || cov.covered >= cov.total) return null;
                return (
                  <span className="text-[10px] text-[var(--foreground-muted)] ml-auto">
                    {cov.covered}/{cov.total}
                  </span>
                );
              })()}
            </button>
          );
        })}
        {selectedSets.length === 0 && (
          <span className="text-[11px] text-[var(--foreground-muted)] px-1">No sets available</span>
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          className="h-7 px-3 rounded-md text-[11px] text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className="h-7 px-3 rounded-md text-[11px] bg-[var(--foreground)] text-[var(--panel-bg)] font-medium transition-colors"
          onClick={handleSubmit}
          disabled={!name.trim() || !groupName.trim()}
        >
          Save
        </button>
      </div>
    </div>
  );
}
