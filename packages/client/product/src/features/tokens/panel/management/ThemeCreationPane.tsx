import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { UNGROUPED_TOKEN_THEME_GROUP_ID } from '@repo/engine/tokens';
import type { TokenSetStatus } from '@repo/engine/tokens';
import { Select } from '@repo/ui-kit/inputs/Select';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import {
  useActiveTokenThemes,
  useOrderedSets,
  useSetStatuses,
  useTokenThemes,
} from '@/features/editor/core/tokens';
import {
  WORK_SURFACE_PRIMARY_ACTION_CLASS,
  WORK_SURFACE_SECONDARY_ACTION_CLASS,
} from '@/shared/app-shell/workSurfaceCard';
import { membershipOf } from '../../shared/domain/themeMembership';
import { PANEL_SEGMENTS_CLASS } from '../panelSegments';
import { useTokenThemeManagement } from '../../themes/hooks/useTokenThemeManagement';
import { FORM_FIELD_CLASS } from '@/shared/components/form/fields';

/** Labels are captions; every control under one is 30px tall with the same corners. */
const FIELD_LABEL = 'text-caption text-app-label-muted';

/** Name and set membership are saved together; creation does not activate a theme. */
export function ThemeCreationPane({
  groupId,
  onCreated,
  onCancel,
}: {
  readonly groupId: string;
  readonly onCreated: (themeId: string) => void;
  readonly onCancel: () => void;
}) {
  const manage = useTokenThemeManagement();
  const sets = useOrderedSets();
  const themes = useTokenThemes();
  const activeThemes = useActiveTokenThemes();
  const statuses = useSetStatuses();
  const activeId = activeThemes.get(groupId);
  const active = activeId ? themes.get(activeId) : undefined;
  const [name, setName] = useState('');
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [selectedGroupId, setSelectedGroupId] = useState(groupId);
  const [membership, setMembership] = useState<
    ReadonlyMap<string, TokenSetStatus>
  >(
    () =>
      new Map(
        sets.map((set) => [
          set.id,
          active
            ? membershipOf(active, set.id)
            : (statuses.get(set.id) ?? 'disabled'),
        ]),
      ),
  );
  const errorId = useId();
  const [error, setError] = useState<{
    kind: 'name' | 'save';
    message: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (saving) return;
    const nameError = manage.themeNameError(selectedGroupId, name);
    const selectedSets = sets.map((set) => ({
      setId: set.id,
      status: membership.get(set.id) ?? ('disabled' as const),
    }));
    const failure = nameError;
    if (failure) {
      // Commit the quiet description before focus exposes the error.
      flushSync(() => setError({ kind: 'name', message: failure }));
      nameInputRef.current?.focus();
      return;
    }
    setSaving(true);
    const id = await manage.createTheme(selectedGroupId, name, selectedSets);
    setSaving(false);
    if (id !== null) onCreated(id);
    else setError({ kind: 'save', message: 'Could not create the theme' });
  };
  return (
    <div
      className='flex flex-col gap-4'
      onKeyDown={(event) => {
        if (
          event.key === 'Enter' &&
          event.target instanceof HTMLInputElement &&
          !event.defaultPrevented
        ) {
          event.preventDefault();
          void save();
        }
      }}
    >
      <label className='flex flex-col gap-1.5'>
        <span className={FIELD_LABEL}>Name</span>
        <input
          ref={nameInputRef}
          autoFocus
          aria-label='New theme name'
          aria-invalid={error?.kind === 'name' ? true : undefined}
          aria-describedby={error?.kind === 'name' ? errorId : undefined}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
          disabled={saving}
          className={FORM_FIELD_CLASS}
          placeholder='e.g. High contrast'
        />
      </label>
      <div className='flex flex-col gap-1.5'>
        <div className={`flex items-center justify-between ${FIELD_LABEL}`}>
          <span>Group</span>
          <span className='text-app-label-faint'>Optional</span>
        </div>
        <Select
          aria-label='Group'
          value={selectedGroupId}
          disabled={saving}
          onChange={(id) => {
            setSelectedGroupId(id);
            setError(null);
          }}
          options={[
            { value: UNGROUPED_TOKEN_THEME_GROUP_ID, label: 'No group' },
            ...manage.groups
              .filter((group) => group.id !== UNGROUPED_TOKEN_THEME_GROUP_ID)
              .map((group) => ({ value: group.id, label: group.name })),
          ]}
          className='!h-[30px] w-full !rounded-[8px] !text-label'
        />
      </div>
      <div className='flex flex-col gap-3'>
        <h3 className={FIELD_LABEL}>Sets used by this theme</h3>
        {sets.length === 0 ? (
          <p className='text-label leading-5 text-app-label-faint'>
            No sets yet. Sets you add later can be included from Manage.
          </p>
        ) : null}
        {sets.map((set) => (
          <div
            key={set.id}
            role='group'
            aria-label={`${set.name} membership`}
            className='flex flex-col gap-1.5'
          >
            <span className='truncate text-label font-medium text-foreground'>
              {set.name}
            </span>
            <SegmentedControl
              className={PANEL_SEGMENTS_CLASS}
              value={membership.get(set.id) ?? 'disabled'}
              onChange={(status) =>
                setMembership((previous) =>
                  new Map(previous).set(set.id, status),
                )
              }
              options={[
                {
                  value: 'enabled' as const,
                  content: 'Included',
                  disabled: saving,
                },
                {
                  value: 'reference-only' as const,
                  // The whole phrase would touch its segment's edges in a narrow panel.
                  content: 'Reference',
                  ariaLabel: 'Reference only',
                  disabled: saving,
                },
                {
                  value: 'disabled' as const,
                  content: 'Off',
                  disabled: saving,
                },
              ]}
            />
          </div>
        ))}
      </div>
      {error ? (
        <InlineNotice
          id={errorId}
          appearance={error.kind === 'name' ? 'plain' : 'surface'}
          live={error.kind === 'name' ? 'off' : 'assertive'}
          severity='error'
        >
          {error.message}
        </InlineNotice>
      ) : null}
      <div className='flex justify-end gap-2'>
        <button
          type='button'
          className={WORK_SURFACE_SECONDARY_ACTION_CLASS}
          disabled={saving}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type='button'
          className={WORK_SURFACE_PRIMARY_ACTION_CLASS}
          disabled={saving}
          aria-busy={saving || undefined}
          onClick={() => void save()}
        >
          Create theme
        </button>
      </div>
    </div>
  );
}
