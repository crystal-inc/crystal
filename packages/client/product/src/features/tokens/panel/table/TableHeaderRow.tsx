import { UNGROUPED_TOKEN_THEME_GROUP_ID } from '@repo/engine/tokens';
import { Select } from '@repo/ui-kit/inputs/Select';
import {
  useTokenThemeGroups,
  useTokenThemes,
  useTokensPanelView,
} from '@/features/editor/core/tokens';

/** Comparison selects a group only when the document has several. */
export function TableHeaderRow({
  beforeGroupChange,
}: {
  readonly beforeGroupChange?: () => Promise<boolean>;
}) {
  const panelView = useTokensPanelView();
  const groups = useTokenThemeGroups();
  const themes = useTokenThemes();
  const available = [...groups.values()].filter((group) =>
    group.themeIds.some((id) => themes.has(id)),
  );
  const groupId =
    panelView.columns.kind === 'themes'
      ? panelView.columns.groupId
      : (available[0]?.id ?? '');
  if (available.length <= 1) return null;
  return (
    <Select
      value={groupId}
      onChange={async (next) => {
        if (beforeGroupChange && !(await beforeGroupChange())) return;
        panelView.setColumns({ kind: 'themes', groupId: next });
      }}
      options={available.map((group) => ({
        value: group.id,
        label:
          group.id === UNGROUPED_TOKEN_THEME_GROUP_ID ? 'Themes' : group.name,
      }))}
      aria-label='Compare themes'
      className='!h-[30px] w-[128px] min-w-0 shrink font-medium'
    />
  );
}
