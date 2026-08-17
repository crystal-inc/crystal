import { Select, type SelectNode } from '@repo/ui-kit/inputs/Select';
import {
  useThemeGroups,
  useThemes,
  useActiveThemes,
  useTokenActions,
} from '@/features/editor/core/tokens';
import { runNotifiedAction } from '@/shared/runNotifiedAction';

/** Trigger text while no Group has an active Theme — the one state a joined
 *  list of names cannot describe, and the one that still has to say what the
 *  control is now that the caption beside it is gone. */
const EMPTY_SUMMARY = 'No active Themes';

/**
 * Persistent bar above the canvas: ONE control for what the document is
 * currently themed as. Hidden while no Theme Groups exist.
 *
 * The control is the same grouped multi-select the Tokens panel's Themes
 * section uses — Theme Groups are its groups, their Themes its leaves — because
 * that is the shape of the domain: at most one active Theme per Group, several
 * Groups active at once, and the UNION of those Themes is what resolves the
 * effective Set statuses (§10.3). One control says that; a row of one select per
 * Group said only that Groups exist.
 *
 * The exclusivity is NOT enforced here. Every toggle goes through the canonical
 * `selectTheme` / `unselectTheme` commands, which already replace only their own
 * Group's active Theme and land as a single labeled undo entry; a second copy of
 * that rule on this bar is a second place for it to drift. Picking the Theme
 * that is already active clears its Group — the "None" option's job, now that
 * the leaves carry their own selected state.
 *
 * The control carries its own accessible name and a FIXED width, so it needs no
 * visible caption and the top bar does not reflow as Themes are toggled: the
 * trigger truncates its summary instead of resizing the row around it.
 */
export function ThemeSwitcher() {
  const themeGroups = useThemeGroups();
  const themes = useThemes();
  const activeThemes = useActiveThemes();
  const { selectTheme, unselectTheme } = useTokenActions();

  const groupList = [...themeGroups.values()];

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

  // The names themselves, joined — one derivation that reads correctly at every
  // cardinality ("Light" for one, "Light,Compact" for two) where a count said
  // only how many. It comes out empty for none, which is the one case
  // EMPTY_SUMMARY covers.
  const activeSummary = activeNames.map((theme) => theme.name).join(',');

  const toggleTheme = (themeId: string) => {
    const groupId = groupIdByTheme.get(themeId);
    if (groupId === undefined) return;
    void (activeThemes.get(groupId) === themeId
      ? runNotifiedAction('clear the Theme', () => unselectTheme(groupId))
      : runNotifiedAction('switch Theme', () => selectTheme(groupId, themeId)));
  };

  if (groupList.length === 0) return null;

  return (
    <div className='pointer-events-auto flex shrink-0 items-center px-3 py-1'>
      <Select
        multiple
        values={activeNames.map((theme) => theme.id)}
        onToggle={toggleTheme}
        options={options}
        summary={activeSummary === '' ? EMPTY_SUMMARY : activeSummary}
        className='w-40'
        aria-label='theme'
      />
    </div>
  );
}
