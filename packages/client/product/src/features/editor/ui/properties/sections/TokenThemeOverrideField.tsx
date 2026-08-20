import { Select, type SelectNode } from '@repo/ui-kit/inputs/Select';
import { ColorsIcon } from '@repo/ui-kit/icons';
import { useActiveTokenThemes } from '@/features/editor/core/tokens';
import { useTokenThemeOverrides } from '@/features/tokens/shared/hooks';
import { Properties } from '../index';

interface TokenThemeOverrideFieldProps {
  nodeId: string;
}

/**
 * Which Token Theme this node resolves in, overriding the document's own.
 *
 * It lives in APPEARANCE rather than in a section of its own. A section is a
 * heading plus a disclosure over a single control, which spends a whole
 * category on one row and says the control's name twice; and what this row
 * does — change how the node looks without changing anything about the node —
 * is what the rest of Appearance does too.
 *
 * ONE control, with the Token Theme Groups as headers inside its menu, the
 * same shape as the active-Themes control the Tokens panel opens with, because
 * it is the same question asked of one node instead of the document. A row per
 * Group said the same thing at four times the height, and put a label column
 * beside a name the menu already prints.
 *
 * Multi-select for the reason that control is: a node overrides Groups
 * INDEPENDENTLY — light in one, compact in another — so the answer is a set,
 * not a choice. Within a Group it is still one Theme, which is what the toggle
 * enforces: picking one replaces that Group's override rather than adding to
 * it, and picking the one already set clears it back to inherited.
 */
export function TokenThemeOverrideField({
  nodeId,
}: TokenThemeOverrideFieldProps) {
  const { overrides, themeGroups, themes, setOverride } =
    useTokenThemeOverrides(nodeId);
  const activeThemes = useActiveTokenThemes();

  if (themeGroups.size === 0) return null;

  const groupList = [...themeGroups.values()];

  // A Group contributes a header only for Themes that still exist, so a stale
  // id can never print a header over an empty list.
  const options: SelectNode[] = groupList.map((group) => ({
    label: group.name,
    options: group.themeIds.flatMap((themeId) => {
      const theme = themes.get(themeId);
      return theme ? [{ value: theme.id, label: theme.name }] : [];
    }),
  }));

  /** Which Group a Theme belongs to — whose override a toggle acts on. */
  const groupIdByTheme = new Map<string, string>();
  for (const group of groupList) {
    for (const themeId of group.themeIds) groupIdByTheme.set(themeId, group.id);
  }

  // Read in Group order, and only for Themes that still exist, so a stale
  // override cannot light up an option the control does not render.
  const overridden = groupList.flatMap((group) => {
    const themeId = overrides[group.id];
    const theme = themeId === undefined ? undefined : themes.get(themeId);
    return theme ? [theme] : [];
  });

  /**
   * What the node resolves in when it overrides nothing — the document's own
   * active Themes, named.
   *
   * Naming them is the point: this control is read to find out what a node is
   * currently doing, and "no override" answers a question nobody asked. The
   * document's choice IS the node's answer until something here changes it.
   */
  const inherited = groupList.flatMap((group) => {
    const themeId = activeThemes.get(group.id);
    const theme = themeId === undefined ? undefined : themes.get(themeId);
    return theme ? [theme] : [];
  });

  const [firstOverride] = overridden;
  const [firstInherited] = inherited;
  const summary =
    firstOverride !== undefined
      ? // A lone override reads as itself — a count would say less than its name.
        overridden.length === 1
        ? firstOverride.name
        : `${overridden.length} overrides`
      : firstInherited !== undefined
        ? inherited.length === 1
          ? firstInherited.name
          : `${inherited.length} inherited`
        : // Nothing overridden and nothing active to inherit: the control has
          // to say what it is FOR, since there is no state for it to report.
          'Select theme override';

  const hasThemes = groupList.some((group) =>
    group.themeIds.some((themeId) => themes.has(themeId)),
  );

  return (
    <Properties.Field>
      <Properties.Grid>
        <div className='col-span-2 flex items-center gap-2'>
          <ColorsIcon
            aria-hidden='true'
            size={12}
            className='shrink-0 text-foreground-muted'
          />
          <Select
            multiple
            // Nothing to choose from: the summary still reads, but there is no
            // menu worth opening onto.
            disabled={!hasThemes}
            values={overridden.map((theme) => theme.id)}
            onToggle={(themeId) => {
              const groupId = groupIdByTheme.get(themeId);
              if (groupId === undefined) return;
              setOverride(
                groupId,
                overrides[groupId] === themeId ? null : themeId,
              );
            }}
            options={options}
            summary={summary}
            // The glyph beside it is decorative, so this is the control's only
            // name.
            aria-label='Theme overrides'
            className='min-w-0 flex-1'
          />
        </div>
      </Properties.Grid>
    </Properties.Field>
  );
}
