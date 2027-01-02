import { useState, type ReactNode } from 'react';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { Plus } from '@repo/ui-kit/icons';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { Select, SelectTrigger } from '@repo/ui-kit/inputs/Select';
import { cn } from '@repo/ui-kit/utils/cn';
import { Tooltip } from '@repo/ui-kit/overlays';
import { UNGROUPED_TOKEN_THEME_GROUP_ID } from '@repo/engine/tokens';
import { useTokenActions } from '@/features/editor/core/tokens';
import {
  FILE_PANEL_ICON_CLASS,
  FILE_PANEL_ROW_CLASS,
  FILE_PANEL_TEXT_CLASS,
} from '@/shared/app-shell/filePanelRows';
import { runNotifiedAction } from '@/shared/runNotifiedAction';
import { useTokenThemeManagement } from '../../themes/hooks/useTokenThemeManagement';
import { themeHeaderLayout, type ThemeGroupRow } from '../domain/themeControls';
import { FORM_SEGMENTS_CLASS } from '@/shared/components/form/fields';
import { PanelAddButton } from './PanelAddButton';

const ADD_THEME = 'Add theme';

function ThemeRowFrame({
  label,
  children,
}: {
  /** Shown above the row; the control itself carries its name. */
  readonly label: string | null;
  readonly children: ReactNode;
}) {
  return (
    <div className='flex min-w-0 flex-col gap-1'>
      {label === null ? null : (
        <span className='text-caption text-app-label-muted'>{label}</span>
      )}
      {children}
    </div>
  );
}

/** One group: switches its theme, and beside that adds another. */
function ThemeRow({
  row,
  label,
  addLabel,
  hideLabel,
  onChoose,
  onCreateTheme,
}: {
  readonly row: ThemeGroupRow;
  readonly label: string;
  readonly addLabel: string;
  readonly hideLabel: boolean;
  readonly onChoose: (groupId: string, themeId: string) => void;
  readonly onCreateTheme: (groupId?: string) => void;
}) {
  return (
    <ThemeRowFrame label={hideLabel ? null : label}>
      <div className='flex min-w-0 gap-2'>
        {row.control === 'segmented' ? (
          <SegmentedControl
            ariaLabel={label}
            className={cn('min-w-0 flex-1', FORM_SEGMENTS_CLASS)}
            value={row.activeThemeId}
            onChange={(id) => onChoose(row.groupId, id)}
            options={row.themes.map((theme) => ({
              value: theme.id,
              content: (
                <span className='truncate px-2' title={theme.name}>
                  {theme.name}
                </span>
              ),
            }))}
          />
        ) : (
          <Select
            value={row.activeThemeId ?? ''}
            onChange={(id) => onChoose(row.groupId, id)}
            options={row.themes.map((theme) => ({
              value: theme.id,
              label: theme.name,
            }))}
            placeholder='Choose theme'
            aria-label={label}
            className='!h-[30px] min-w-0 flex-1 !rounded-[8px] font-medium'
          />
        )}
        <PanelAddButton
          label={addLabel}
          onClick={() => onCreateTheme(row.groupId)}
        />
      </div>
    </ThemeRowFrame>
  );
}

/**
 * Switches the active theme of each group. Adding one stays in sight whatever the control:
 * with no themes, one of several, or all of them behind the summary.
 */
export function ThemeGroupControls({
  onCreateTheme,
  beforeThemeChange,
}: {
  readonly onCreateTheme: (groupId?: string) => void;
  readonly beforeThemeChange?: () => Promise<boolean>;
}) {
  const manage = useTokenThemeManagement();
  const { selectTokenTheme } = useTokenActions();
  const [summaryAnchor, setSummaryAnchor] = useState<HTMLElement | null>(null);
  const layout = themeHeaderLayout(
    manage.groups,
    manage.themes,
    manage.activeThemes,
  );
  if (layout.kind === 'none')
    return (
      <button
        type='button'
        onClick={() => onCreateTheme()}
        className={cn(FILE_PANEL_ROW_CLASS, FILE_PANEL_TEXT_CLASS)}
      >
        <span className={FILE_PANEL_ICON_CLASS}>
          <Plus aria-hidden='true' size={14} strokeWidth={1.5} />
        </span>
        {ADD_THEME}
      </button>
    );

  const choose = async (groupId: string, themeId: string) => {
    const row = layout.rows.find((candidate) => candidate.groupId === groupId);
    if (row?.activeThemeId === themeId) return;
    if (beforeThemeChange && !(await beforeThemeChange())) return;
    void runNotifiedAction('switch Theme', () =>
      selectTokenTheme(groupId, themeId),
    );
  };
  const single = layout.rows.length === 1;
  const rows = (
    <div className='flex min-w-0 flex-col gap-3'>
      {layout.rows.map((row) => (
        <ThemeRow
          key={row.groupId}
          row={row}
          label={
            single || row.groupId === UNGROUPED_TOKEN_THEME_GROUP_ID
              ? 'Themes'
              : row.name
          }
          addLabel={single ? ADD_THEME : `${ADD_THEME} to ${row.name}`}
          hideLabel={single}
          onChoose={choose}
          onCreateTheme={onCreateTheme}
        />
      ))}
    </div>
  );
  if (layout.kind === 'rows') return rows;

  return (
    <>
      <div className='flex min-w-0 gap-2'>
        <Tooltip text={layout.summary}>
          <SelectTrigger
            appearance='surface'
            aria-label={`Themes: ${layout.summary}`}
            aria-haspopup='dialog'
            label={layout.summary}
            chevronSize={10}
            fadeText={false}
            disabled={false}
            open={summaryAnchor !== null}
            onClick={(event) =>
              setSummaryAnchor(summaryAnchor ? null : event.currentTarget)
            }
            className='!h-[30px] min-w-0 flex-1 !rounded-[8px] font-medium'
          />
        </Tooltip>
        <PanelAddButton label={ADD_THEME} onClick={() => onCreateTheme()} />
      </div>
      {summaryAnchor ? (
        <Popover
          anchor={summaryAnchor}
          onClose={() => setSummaryAnchor(null)}
          placement='bottom-start'
          gap={6}
          aria-label='Themes'
          className='w-[280px] p-2'
        >
          {rows}
        </Popover>
      ) : null}
    </>
  );
}
