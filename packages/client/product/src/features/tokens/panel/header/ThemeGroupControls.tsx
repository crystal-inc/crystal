import { useId, useState, type ReactNode } from 'react';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { PANEL_SURFACE_STYLE } from '@repo/ui-kit/containers/panelSurface';
import { ChevronDown, Plus } from '@repo/ui-kit/icons';
import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import { Select } from '@repo/ui-kit/inputs/Select';
import { cn } from '@repo/ui-kit/utils/cn';
import { Tooltip } from '@repo/ui-kit/overlays';
import { UNGROUPED_TOKEN_THEME_GROUP_ID } from '@repo/engine/tokens';
import { useTokenActions } from '@/features/editor/core/tokens';
import { runNotifiedAction } from '@/shared/runNotifiedAction';
import { useTokenThemeManagement } from '../../themes/hooks/useTokenThemeManagement';
import { HEADER_TEXT_BUTTON_CLASS } from './headerButtonStyles';
import { themeHeaderLayout, type ThemeGroupRow } from '../domain/themeControls';

const ADD_BUTTON = HEADER_TEXT_BUTTON_CLASS;

function AddThemeContent() {
  return (
    <span className='flex items-center justify-center gap-2 whitespace-nowrap'>
      <span className='grid size-4 place-items-center'>
        <Plus aria-hidden='true' size={14} strokeWidth={1.5} />
      </span>
      Add theme
    </span>
  );
}

function ThemeRowFrame({
  label,
  labelId,
  children,
  compact = false,
  hideLabel = false,
}: {
  readonly label: string;
  readonly labelId: string;
  readonly children: ReactNode;
  readonly compact?: boolean;
  readonly hideLabel?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-1',
        compact && 'w-fit max-w-full',
      )}
    >
      <span
        id={labelId}
        className={
          hideLabel ? 'sr-only' : 'text-property-label text-app-label-muted'
        }
      >
        {label}
      </span>
      {children}
    </div>
  );
}

function ThemeRow({
  row,
  label,
  onChoose,
  onCreateTheme,
  compact,
  hideLabel,
}: {
  readonly row: ThemeGroupRow;
  readonly label: string;
  readonly onChoose: (groupId: string, themeId: string) => void;
  readonly onCreateTheme?: (groupId?: string) => void;
  readonly compact: boolean;
  readonly hideLabel: boolean;
}) {
  const labelId = useId();
  return (
    <ThemeRowFrame
      label={label}
      labelId={labelId}
      compact={compact}
      hideLabel={hideLabel}
    >
      {row.control === 'segmented' ? (
        <div role='group' aria-labelledby={labelId} className='w-full min-w-0'>
          <SegmentedControl
            className='h-7 w-fit max-w-full !overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>button]:!h-7 [&>button]:w-24 [&>button]:flex-none [&>button:last-child]:px-2'
            value={row.activeThemeId}
            onChange={(id) => onChoose(row.groupId, id)}
            options={row.themes.map((theme) => ({
              value: theme.id,
              title: theme.name,
              content: <span className='truncate px-2'>{theme.name}</span>,
            }))}
            trailingAction={
              onCreateTheme
                ? {
                    content: <AddThemeContent />,
                    ariaLabel: `Add theme to ${row.name}`,
                    onClick: () => onCreateTheme(row.groupId),
                  }
                : undefined
            }
          />
        </div>
      ) : (
        <div className='flex min-w-0 gap-3'>
          <Select
            value={row.activeThemeId ?? ''}
            onChange={(id) => onChoose(row.groupId, id)}
            options={row.themes.map((theme) => ({
              value: theme.id,
              label: theme.name,
            }))}
            placeholder='Choose theme'
            aria-label={label}
            className='!h-7 w-24 shrink-0 font-medium'
          />
          {onCreateTheme && (
            <button
              type='button'
              aria-label={`Add theme to ${row.name}`}
              onClick={() => onCreateTheme(row.groupId)}
              className={ADD_BUTTON}
            >
              <AddThemeContent />
            </button>
          )}
        </div>
      )}
    </ThemeRowFrame>
  );
}

/** Theme creation remains visible when there are no themes or switching controls collapse. */
export function ThemeGroupControls({
  tokenAction,
  onCreateTheme,
  beforeThemeChange,
  compact = false,
}: {
  readonly onCreateTheme: (groupId?: string) => void;
  readonly tokenAction?: ReactNode;
  readonly beforeThemeChange?: () => Promise<boolean>;
  /** Fit beside the primary action, keeping a single row's label accessible. */
  readonly compact?: boolean;
}) {
  const manage = useTokenThemeManagement();
  const { selectTokenTheme } = useTokenActions();
  const [summaryAnchor, setSummaryAnchor] = useState<HTMLElement | null>(null);
  const labelId = useId();
  const layout = themeHeaderLayout(
    manage.groups,
    manage.themes,
    manage.activeThemes,
  );
  const singleGroup =
    layout.kind === 'rows' && layout.rows.length === 1
      ? layout.rows[0]?.groupId
      : undefined;
  const addTheme = (
    <button
      type='button'
      onClick={() => onCreateTheme(singleGroup)}
      className={ADD_BUTTON}
    >
      <AddThemeContent />
    </button>
  );
  const actions = tokenAction ? (
    <div className='grid min-w-0 grid-cols-2 gap-1'>
      {tokenAction}
      {addTheme}
    </div>
  ) : null;
  if (layout.kind === 'none')
    return (
      <ThemeRowFrame label='Themes' labelId={labelId} hideLabel={compact}>
        {actions ?? addTheme}
      </ThemeRowFrame>
    );

  const choose = async (groupId: string, themeId: string) => {
    const row = layout.rows.find((candidate) => candidate.groupId === groupId);
    if (row?.activeThemeId === themeId) return;
    if (beforeThemeChange && !(await beforeThemeChange())) return;
    void runNotifiedAction('switch Theme', () =>
      selectTokenTheme(groupId, themeId),
    );
  };
  const rows = layout.rows.map((row) => (
    <ThemeRow
      key={row.groupId}
      row={row}
      label={
        layout.rows.length === 1 ||
        row.groupId === UNGROUPED_TOKEN_THEME_GROUP_ID
          ? 'Themes'
          : row.name
      }
      onChoose={choose}
      onCreateTheme={
        actions && singleGroup !== undefined ? undefined : onCreateTheme
      }
      compact={compact}
      hideLabel={compact && layout.rows.length === 1}
    />
  ));
  if (layout.kind === 'rows')
    return (
      <>
        {actions}
        <div
          className={cn('flex flex-col gap-3', compact && 'w-fit max-w-full')}
        >
          {rows}
        </div>
      </>
    );

  return (
    <>
      {actions}
      <ThemeRowFrame label='Themes' labelId={labelId} compact={compact}>
        <div className='flex min-w-0 items-center gap-3'>
          <Tooltip text={layout.summary}>
            <button
              type='button'
              aria-label={`Themes: ${layout.summary}`}
              aria-haspopup='dialog'
              aria-expanded={summaryAnchor !== null}
              onClick={(event) =>
                setSummaryAnchor(summaryAnchor ? null : event.currentTarget)
              }
              className='flex h-7 w-24 shrink-0 items-center gap-1.5 rounded-md bg-app-tile px-2 text-label font-medium'
            >
              <span className='truncate'>{layout.summary}</span>
              <ChevronDown
                aria-hidden='true'
                size={10}
                className='ml-auto shrink-0 opacity-60'
              />
            </button>
          </Tooltip>
          {!actions && addTheme}
        </div>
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
              className='flex w-[280px] flex-col gap-2 rounded-[12px] p-2'
            >
              {rows}
            </div>
          </Popover>
        ) : null}
      </ThemeRowFrame>
    </>
  );
}
