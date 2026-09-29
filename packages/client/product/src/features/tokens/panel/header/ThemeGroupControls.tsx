import { useId, useState, type ReactNode } from 'react';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { PANEL_SURFACE_STYLE } from '@repo/ui-kit/containers/panelSurface';
import { ChevronDown } from '@repo/ui-kit/icons';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { Select } from '@repo/ui-kit/inputs/Select';
import {
  useActiveTokenThemes,
  useTokenActions,
  useTokenThemeGroups,
  useTokenThemes,
} from '@/features/editor/core/tokens';
import { runNotifiedAction } from '@/shared/runNotifiedAction';
import { themeHeaderLayout, type ThemeGroupRow } from '../domain/themeControls';

/** One header row: the 40px label slot, then the row's control. */
function ThemeRowFrame({
  label,
  labelId,
  children,
}: {
  readonly label: string;
  readonly labelId?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className='flex items-center gap-2'>
      <span
        id={labelId}
        className='w-10 shrink-0 truncate text-property-label text-app-label-muted'
      >
        {label}
      </span>
      {children}
    </div>
  );
}

interface ThemeRowProps {
  readonly row: ThemeGroupRow;
  readonly onChoose: (groupId: string, themeId: string) => void;
}

function ThemeRow({ row, onChoose }: ThemeRowProps) {
  const labelId = useId();
  return (
    <ThemeRowFrame label={row.name} labelId={labelId}>
      {row.control === 'segmented' ? (
        <div role='group' aria-labelledby={labelId} className='min-w-0 flex-1'>
          <SegmentedControl
            value={row.activeThemeId}
            onChange={(themeId) => onChoose(row.groupId, themeId)}
            options={row.themes.map((member) => ({
              value: member.id,
              title: member.name,
              content: <span className='truncate px-2'>{member.name}</span>,
            }))}
          />
        </div>
      ) : (
        <Select
          value={row.activeThemeId ?? ''}
          onChange={(themeId) => onChoose(row.groupId, themeId)}
          options={row.themes.map((member) => ({
            value: member.id,
            label: member.name,
          }))}
          placeholder='Choose'
          aria-label={row.name}
          className='min-w-0 flex-1'
        />
      )}
    </ThemeRowFrame>
  );
}

/**
 * Theme switching in the Tokens panel header (spec §4.1.3): one row per Theme
 * group — a segmented control up to three Themes, a select beyond — collapsed
 * into one summary row that opens the same rows in a popover once there are
 * four or more groups. With no Themes, one quiet "Themes · Set up themes" row
 * in the same grid asks for Theme management (the Table's Themes area) —
 * never a dead select. Existing Themes are edited there too.
 */
export function ThemeGroupControls({
  onEditThemes,
}: {
  readonly onEditThemes: () => void;
}) {
  const groups = useTokenThemeGroups();
  const themes = useTokenThemes();
  const active = useActiveTokenThemes();
  const { selectTokenTheme } = useTokenActions();
  const [summaryAnchor, setSummaryAnchor] = useState<HTMLElement | null>(null);

  const layout = themeHeaderLayout([...groups.values()], themes, active);
  if (layout.kind === 'none') {
    return (
      <ThemeRowFrame label='Themes'>
        <button
          type='button'
          onClick={onEditThemes}
          className='flex h-7 items-center rounded-md px-2 text-label text-app-label-muted transition-colors hover:bg-surface-hover hover:text-foreground'
        >
          Set up themes
        </button>
      </ThemeRowFrame>
    );
  }

  const choose = (groupId: string, themeId: string) => {
    // Re-choosing the active Theme is not a switch: writing it anyway would
    // leave an empty "Switch theme" entry on the undo stack.
    const row = layout.rows.find((candidate) => candidate.groupId === groupId);
    if (row?.activeThemeId === themeId) return;
    void runNotifiedAction('switch Theme', () =>
      selectTokenTheme(groupId, themeId),
    );
  };
  const rows = layout.rows.map((row) => (
    <ThemeRow key={row.groupId} row={row} onChoose={choose} />
  ));

  if (layout.kind === 'rows') {
    return <div className='flex flex-col gap-1'>{rows}</div>;
  }

  return (
    <div className='flex items-center gap-2'>
      <button
        type='button'
        aria-haspopup='dialog'
        aria-expanded={summaryAnchor !== null}
        onClick={(event) =>
          setSummaryAnchor(summaryAnchor ? null : event.currentTarget)
        }
        className='flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md bg-[var(--panel-input-bg)] px-2 text-label'
      >
        <span className='truncate'>{layout.summary}</span>
        <ChevronDown
          aria-hidden='true'
          size={10}
          className='ml-auto shrink-0 opacity-60'
        />
      </button>
      {summaryAnchor ? (
        <Popover
          anchor={summaryAnchor}
          onClose={() => setSummaryAnchor(null)}
          placement='bottom-start'
          gap={6}
          surface='bare'
        >
          <div
            role='dialog'
            aria-label='Themes'
            style={PANEL_SURFACE_STYLE}
            className='flex w-[280px] flex-col gap-1 rounded-[12px] p-2'
          >
            {rows}
          </div>
        </Popover>
      ) : null}
    </div>
  );
}
