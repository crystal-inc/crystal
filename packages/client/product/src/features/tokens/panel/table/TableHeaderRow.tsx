import type { ReactNode } from 'react';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { PanelLeftClose, PanelLeftOpen } from '@repo/ui-kit/icons';
import { Select } from '@repo/ui-kit/inputs/Select';
import {
  useActiveTokenSet,
  useTokenSets,
  useTokenThemeGroups,
  useTokenThemes,
  useTokensPanelView,
  VALUE_COLUMNS,
} from '@/features/editor/core/tokens';
import { TokenSearchInput } from '../header/TokenSearchInput';

const VALUE = 'value';
const THEMES_PREFIX = 'themes:';

/**
 * The Table's search row (where the List has search + Set filter): fold the
 * left column, search, choose the columns — Value (one Set) or one column per
 * Theme of a group (spec §6) — and the row's primary action at its end.
 */
export function TableHeaderRow({
  query,
  onQueryChange,
  action,
}: {
  readonly query: string;
  readonly onQueryChange: (query: string) => void;
  readonly action?: ReactNode;
}) {
  const panelView = useTokensPanelView();
  const groups = useTokenThemeGroups();
  const themes = useTokenThemes();
  const { activeSetId } = useActiveTokenSet();
  const sets = useTokenSets();
  const setName =
    activeSetId === null ? undefined : sets.get(activeSetId)?.name;
  const themed = [...groups.values()].filter((group) =>
    group.themeIds.some((id) => themes.has(id)),
  );
  const collapsed = panelView.sidebarCollapsed;
  const toggleLabel = collapsed
    ? 'Show sets and themes'
    : 'Hide sets and themes';

  return (
    <div className='flex items-center gap-1.5'>
      <IconButton
        icon={collapsed ? PanelLeftOpen : PanelLeftClose}
        ariaLabel={toggleLabel}
        title={toggleLabel}
        size={14}
        // `!`: IconButton's own `h-8 w-8` would otherwise win the cascade
        // (`cn` is plain clsx, and Tailwind emits h-8 after h-7).
        className='!h-7 !w-7 rounded-md'
        onClick={panelView.toggleSidebar}
      />
      <TokenSearchInput
        query={query}
        onQueryChange={onQueryChange}
        // A narrow panel shrinks the Columns select, not the search: without
        // a floor the search takes the whole shortfall and collapses to its
        // icon, because the select keeps its fixed basis.
        className='min-w-24'
        placeholder={
          panelView.columns.kind === 'value' && setName
            ? `Search ${setName}`
            : 'Search tokens'
        }
      />
      <Select
        value={
          panelView.columns.kind === 'themes'
            ? `${THEMES_PREFIX}${panelView.columns.groupId}`
            : VALUE
        }
        onChange={(next) =>
          panelView.setColumns(
            next === VALUE
              ? VALUE_COLUMNS
              : { kind: 'themes', groupId: next.slice(THEMES_PREFIX.length) },
          )
        }
        options={[
          { value: VALUE, label: 'Columns: Value' },
          ...themed.map((group) => ({
            value: `${THEMES_PREFIX}${group.id}`,
            label: `Columns: ${group.name}`,
          })),
        ]}
        aria-label='Columns'
        className='w-[128px] min-w-0 shrink'
      />
      {action}
    </div>
  );
}
