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
  useActiveTokenThemes,
  useTokenThemeGroups,
  useTokenThemes,
  useTokenActions,
} from '@/features/editor/core/tokens';
import { ManageTokenThemesModal } from '@/features/tokens/themes/components/ManageTokenThemesModal';
import { runNotifiedAction } from '@/shared/runNotifiedAction';

/**
 * Token Themes: ONE control summarising what is active, plus the way in to editing.
 *
 * The control is a grouped multi-select — Token Theme Groups are its groups, their
 * Token Themes its leaves — because that is the shape of the domain: at most one
 * active Token Theme per Group, several Groups active at once, and the UNION of those
 * Token Themes is what resolves the effective Set statuses (§10.3).
 *
 * The exclusivity is NOT enforced here. Every toggle goes through the canonical
 * `selectTokenTheme` / `unselectTokenTheme` commands, which already replace only their own
 * Group's active Token Theme and land as a single labeled undo entry; a second copy of
 * that rule in the panel is a second place for it to drift.
 */
export function TokenThemesSection() {
  const groups = useTokenThemeGroups();
  const themes = useTokenThemes();
  const activeThemes = useActiveTokenThemes();
  const { selectTokenTheme, unselectTokenTheme } = useTokenActions();
  const [editOpen, setEditOpen] = useState(false);

  const groupList = [...groups.values()];

  const options: SelectNode[] = groupList.map((group) => ({
    label: group.name,
    options: group.themeIds.flatMap((themeId) => {
      const tokenTheme = themes.get(themeId);
      return tokenTheme ? [{ value: tokenTheme.id, label: tokenTheme.name }] : [];
    }),
  }));

  /**
   * Is there a Token Theme to pick at all? Asked of the THEMES, not the Groups: a
   * Group holding none is nothing to choose between, and a menu that opens onto
   * a header with nothing under it is worse than one that does not open.
   */
  const hasTokenThemes = groupList.some((group) =>
    group.themeIds.some((themeId) => themes.has(themeId)),
  );

  /** Which Group a Token Theme belongs to — whose active slot a toggle acts on. */
  const groupIdByTokenTheme = new Map<string, string>();
  for (const group of groupList) {
    for (const themeId of group.themeIds) groupIdByTokenTheme.set(themeId, group.id);
  }

  // Read in Group order, and only for Token Themes that still exist, so a stale
  // active entry can never light up an option the control does not render.
  const activeNames = groupList.flatMap((group) => {
    const themeId = activeThemes.get(group.id);
    const tokenTheme = themeId === undefined ? undefined : themes.get(themeId);
    return tokenTheme ? [{ id: tokenTheme.id, name: tokenTheme.name }] : [];
  });

  const [firstActive] = activeNames;
  const summary =
    firstActive === undefined
      ? 'No active Themes'
      : activeNames.length === 1
        // A lone Token Theme reads as itself — a count would say less than its name.
        ? firstActive.name
        : `${activeNames.length} active Themes`;

  const toggleTokenTheme = (themeId: string) => {
    const groupId = groupIdByTokenTheme.get(themeId);
    if (groupId === undefined) return;
    void (activeThemes.get(groupId) === themeId
      ? runNotifiedAction('clear the Theme', () => unselectTokenTheme(groupId))
      : runNotifiedAction('switch Theme', () => selectTokenTheme(groupId, themeId)));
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
        {/* Rendered even with no TokenThemes at all. The control is where TokenThemes
         *  ARE, so it stays put and reads empty rather than being replaced by a
         *  sentence — and the button beside it is how the first one gets made. */}
        <Select
          multiple
          // Nothing to choose from yet: the summary still reads, but there is
          // no menu worth opening onto.
          disabled={!hasTokenThemes}
          values={activeNames.map((tokenTheme) => tokenTheme.id)}
          onToggle={toggleTokenTheme}
          options={options}
          summary={summary}
          aria-label='Active themes'
          className='flex-1 min-w-0'
        />
        {/* One button, two jobs, named for the one it can do: with no TokenThemes
         *  yet there is nothing to edit, and "Edit" would send a first-time
         *  user looking for something that isn't there. */}
        <button
          type='button'
          aria-label={hasTokenThemes ? 'Edit themes' : 'Add theme'}
          title={hasTokenThemes ? 'Edit themes' : 'Add theme'}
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
          {hasTokenThemes ? (
            <Settings2 aria-hidden='true' size={14} strokeWidth={1.75} />
          ) : (
            <Plus aria-hidden='true' size={14} strokeWidth={1.75} />
          )}
          {hasTokenThemes ? 'Edit' : 'Add'}
        </button>
      </div>

      <ManageTokenThemesModal open={editOpen} onClose={() => setEditOpen(false)} />
    </div>
  );
}
