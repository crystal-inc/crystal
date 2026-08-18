import { useState } from 'react';
import { Section } from '@repo/ui-kit/layout/Section';
import { Select, type SelectNode } from '@repo/ui-kit/inputs/Select';
import { Settings2 } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  CONTROL_HEIGHT,
  CONTROL_TILE_ACTIVE_CLASS,
  CONTROL_TILE_CLASS,
} from '@/shared/app-shell';
import {
  useActiveThemes,
  useThemeGroups,
  useThemes,
  useTokenActions,
} from '@/features/editor/core/tokens';
import { ManageThemesModal } from '@/features/tokens/themes/components/ManageThemesModal';
import { runNotifiedAction } from '@/shared/runNotifiedAction';

/**
 * Themes: ONE control summarising what is active, plus the way in to editing.
 *
 * The control is a grouped multi-select — Theme Groups are its groups, their
 * Themes its leaves — because that is the shape of the domain: at most one
 * active Theme per Group, several Groups active at once, and the UNION of those
 * Themes is what resolves the effective Set statuses (§10.3).
 *
 * The exclusivity is NOT enforced here. Every toggle goes through the canonical
 * `selectTheme` / `unselectTheme` commands, which already replace only their own
 * Group's active Theme and land as a single labeled undo entry; a second copy of
 * that rule in the panel is a second place for it to drift.
 */
export function ThemesSection() {
  const groups = useThemeGroups();
  const themes = useThemes();
  const activeThemes = useActiveThemes();
  const { selectTheme, unselectTheme } = useTokenActions();
  const [editOpen, setEditOpen] = useState(false);

  const groupList = [...groups.values()];

  const options: SelectNode[] = groupList.map((group) => ({
    label: group.name,
    options: group.themeIds.flatMap((themeId) => {
      const theme = themes.get(themeId);
      return theme ? [{ value: theme.id, label: theme.name }] : [];
    }),
  }));

  /** Which Group a Theme belongs to — whose active slot a toggle acts on. */
  const groupIdByTheme = new Map<string, string>();
  for (const group of groupList) {
    for (const themeId of group.themeIds) groupIdByTheme.set(themeId, group.id);
  }

  // Read in Group order, and only for Themes that still exist, so a stale
  // active entry can never light up an option the control does not render.
  const activeNames = groupList.flatMap((group) => {
    const themeId = activeThemes.get(group.id);
    const theme = themeId === undefined ? undefined : themes.get(themeId);
    return theme ? [{ id: theme.id, name: theme.name }] : [];
  });

  const [firstActive] = activeNames;
  const summary =
    firstActive === undefined
      ? 'No active Themes'
      : activeNames.length === 1
        // A lone Theme reads as itself — a count would say less than its name.
        ? firstActive.name
        : `${activeNames.length} active Themes`;

  const toggleTheme = (themeId: string) => {
    const groupId = groupIdByTheme.get(themeId);
    if (groupId === undefined) return;
    void (activeThemes.get(groupId) === themeId
      ? runNotifiedAction('clear the Theme', () => unselectTheme(groupId))
      : runNotifiedAction('switch Theme', () => selectTheme(groupId, themeId)));
  };

  return (
    <Section label='Themes' bodyClassName='px-3 pb-2' showSeparator={false}>
      <div className='flex items-center gap-2'>
        {groupList.length === 0 ? (
          <p className='flex-1 min-w-0 py-1 text-caption text-[var(--foreground-muted)]'>
            No Theme Groups yet
          </p>
        ) : (
          <Select
            multiple
            values={activeNames.map((theme) => theme.id)}
            onToggle={toggleTheme}
            options={options}
            summary={summary}
            aria-label='Active themes'
            className='flex-1 min-w-0'
          />
        )}
        <button
          type='button'
          aria-label='Edit themes'
          title='Edit themes'
          style={{ height: CONTROL_HEIGHT }}
          className={cn(
            CONTROL_TILE_CLASS,
            CONTROL_TILE_ACTIVE_CLASS,
            'shrink-0 cursor-pointer gap-1.5 px-2.5 text-section-label font-medium',
          )}
          onClick={() => setEditOpen(true)}
        >
          <Settings2 aria-hidden='true' size={14} strokeWidth={1.75} />
          Edit
        </button>
      </div>

      <ManageThemesModal open={editOpen} onClose={() => setEditOpen(false)} />
    </Section>
  );
}
