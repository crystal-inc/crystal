import { List, Rows3 } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import type { TokensPanelViewMode } from '@/features/editor/core/tokens';
import { HEADER_ICON_BUTTON_CLASS_NAME } from '@/shared/app-shell/controls/headerButton';

const VIEWS = [
  { value: 'list', label: 'List', Icon: List },
  { value: 'table', label: 'Table', Icon: Rows3 },
] as const;

export function TokensViewSwitch({
  view,
  onViewChange,
}: {
  readonly view: TokensPanelViewMode;
  readonly onViewChange: (view: TokensPanelViewMode) => void;
}) {
  return (
    <div role='group' aria-label='View' className='flex shrink-0 gap-1'>
      {VIEWS.map(({ value, label, Icon }) => (
        <Tooltip key={value} label={label}>
          <button
            type='button'
            aria-label={label}
            aria-pressed={view === value}
            className={cn(
              HEADER_ICON_BUTTON_CLASS_NAME,
              'aria-pressed:bg-[var(--editor-list-control)] aria-pressed:text-[var(--editor-list-emphasis)]',
            )}
            onClick={() => onViewChange(value)}
          >
            <Icon aria-hidden='true' size={14} strokeWidth={1.5} />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}
