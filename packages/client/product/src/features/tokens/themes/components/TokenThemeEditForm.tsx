import { useState } from 'react';
import { SectionAddButton } from '@repo/ui-kit/buttons/SectionAddButton';
import type { TokenTheme, TokenThemeSetConfig, TokenSetStatus } from '@repo/engine/tokens';
import { useOrderedSets } from '@/features/editor/core/tokens';
import { TokenSetList } from '../../shared/components/TokenSetList';
import { useCreateTokenSet } from '../../shared/hooks';

interface TokenThemeEditFormProps {
  tokenTheme?: TokenTheme;
  /** The name of the Group that owns `tokenTheme`, resolved from its id. */
  tokenThemeGroupName?: string;
  defaultGroupName?: string;
  existingGroupNames: string[];
  coverage?: Map<string, { covered: number; total: number }>;
  onSave: (name: string, groupName: string, selectedSets: TokenThemeSetConfig[]) => void;
  onCancel: () => void;
}

export function TokenThemeEditForm({ tokenTheme, tokenThemeGroupName, defaultGroupName, existingGroupNames, coverage, onSave, onCancel }: TokenThemeEditFormProps) {
  const orderedSets = useOrderedSets();

  const [name, setName] = useState(tokenTheme?.name ?? '');
  const [groupName, setGroupName] = useState(
    tokenThemeGroupName ?? defaultGroupName ?? '',
  );
  // Status-per-set map seeded from the Token Theme being edited. Sets missing
  // from it (created after it, or never configured) default to 'disabled' on
  // read. This keeps the edit form current with the live set list instead of
  // frozen at creation time.
  const [statuses, setStatuses] = useState<Map<string, TokenSetStatus>>(() => {
    const map = new Map<string, TokenSetStatus>();
    if (tokenTheme) {
      for (const cfg of tokenTheme.sets) map.set(cfg.setId, cfg.status);
    }
    return map;
  });

  const statusOf = (setId: string): TokenSetStatus =>
    statuses.get(setId) ?? 'disabled';

  const setStatus = (setId: string, next: TokenSetStatus) => {
    setStatuses((prev) => new Map(prev).set(setId, next));
  };

  // Making a Set from inside this form is an act with an obvious object: the
  // user is composing a Token Theme and found a Set missing from it. So the new Set
  // arrives INCLUDED, rather than making them answer a question they already
  // answered by creating it here.
  const createSet = useCreateTokenSet((setId) => setStatus(setId, 'enabled'));

  function handleSubmit() {
    if (!name.trim() || !groupName.trim()) return;
    const selectedSets: TokenThemeSetConfig[] = orderedSets.map((s) => ({
      setId: s.id,
      status: statusOf(s.id),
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

      {/* Which Sets this TokenTheme includes — THE panel's Set list, asking this
       *  form's question of each row. It used to be a private copy of the list,
       *  which is how the two came to disagree about typography, hover and
       *  accessible naming; and how composing a Token Theme came to mean leaving it
       *  to make a missing Set. */}
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center justify-between mb-1">
          <span className="text-label text-[var(--foreground-muted)]">Sets</span>
          <SectionAddButton label="Add token set" onClick={createSet.begin} />
        </div>
        {/* The form sits below a list that already scrolls, so its own list
         *  scrolls rather than pushing the Save button off the dialog. */}
        <div className="max-h-40 overflow-y-auto flex flex-col gap-0.5">
          <TokenSetList
            // Nothing is "the current Set" here: a row's name answers the same
            // question its control does, so the whole row stays a target.
            activeSetId={null}
            onRowClick={(setId) =>
              setStatus(setId, statusOf(setId) === 'enabled' ? 'disabled' : 'enabled')
            }
            create={createSet}
            badge={(setId) => {
              const cov = coverage?.get(setId);
              if (!cov || cov.covered >= cov.total) return undefined;
              return `${cov.covered}/${cov.total}`;
            }}
            // Membership, not status: this answer belongs to the Token Theme being
            // edited and is saved with it, so nothing is written to the
            // document's own Set statuses until Save.
            control={(setId) => ({
              kind: 'membership',
              status: statusOf(setId),
              onChange: (next) => setStatus(setId, next),
            })}
          />
        </div>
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
