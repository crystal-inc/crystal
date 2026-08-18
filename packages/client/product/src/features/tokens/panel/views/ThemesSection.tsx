import { useState } from 'react';
import { Select, type SelectNode } from '@repo/ui-kit/inputs/Select';
import { Plus, Settings2 } from '@repo/ui-kit/icons';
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

  /**
   * Is there a Theme to pick at all? Asked of the THEMES, not the Groups: a
   * Group holding none is nothing to choose between, and a menu that opens onto
   * a header with nothing under it is worse than one that does not open.
   */
  const hasThemes = groupList.some((group) =>
    group.themeIds.some((themeId) => themes.has(themeId)),
  );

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
    // No header and no disclosure: this is ONE row, and a section title over a
    // single control says the control's own name twice. It is also the first
    // thing in the panel, so there is nothing above it to be told apart from.
    // `px-2` lines the Select's TEXT up with the Set names below it: a Set row
    // sits at the Sets body's `px-1` plus its own `px-3`, and the Select adds
    // `pl-2` of its own. Matching box edges instead would leave the two labels
    // four pixels apart, and the label is what the eye tracks down the panel.
    <div className='px-2 pt-2 pb-2'>
      <div className='flex items-center gap-2'>
        {/* Rendered even with no Themes at all. The control is where Themes
         *  ARE, so it stays put and reads empty rather than being replaced by a
         *  sentence — and the button beside it is how the first one gets made. */}
        <Select
          multiple
          // Nothing to choose from yet: the summary still reads, but there is
          // no menu worth opening onto.
          disabled={!hasThemes}
          values={activeNames.map((theme) => theme.id)}
          onToggle={toggleTheme}
          options={options}
          summary={summary}
          aria-label='Active themes'
          className='flex-1 min-w-0'
        />
        {/* One button, two jobs, named for the one it can do: with no Themes
         *  yet there is nothing to edit, and "Edit" would send a first-time
         *  user looking for something that isn't there. */}
        <button
          type='button'
          aria-label={hasThemes ? 'Edit themes' : 'Add theme'}
          title={hasThemes ? 'Edit themes' : 'Add theme'}
          style={{ height: CONTROL_HEIGHT }}
          className={cn(
            CONTROL_TILE_CLASS,
            CONTROL_TILE_ACTIVE_CLASS,
            // A floor, not a width: the Select beside it is `flex-1`, so any
            // pixel this button gives up is handed straight to the Select and
            // the whole row shifts. Holding the floor across both labels keeps
            // "Add" becoming "Edit" from moving anything.
            'min-w-[72px] shrink-0 cursor-pointer justify-center gap-1.5 px-2.5 text-section-label font-medium',
          )}
          onClick={() => setEditOpen(true)}
        >
          {hasThemes ? (
            <Settings2 aria-hidden='true' size={14} strokeWidth={1.75} />
          ) : (
            <Plus aria-hidden='true' size={14} strokeWidth={1.75} />
          )}
          {hasThemes ? 'Edit' : 'Add'}
        </button>
      </div>

      <ManageThemesModal open={editOpen} onClose={() => setEditOpen(false)} />
    </div>
  );
}
