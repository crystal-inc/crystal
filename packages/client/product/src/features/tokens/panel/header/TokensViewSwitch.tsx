import { List, Rows3 } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import type { TokensPanelViewMode } from '@/features/editor/core/tokens';
import { HEADER_ICON_BUTTON_CLASS } from './headerButtonStyles';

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
    <div role='group' aria-label='View' className='flex shrink-0'>
      {VIEWS.map(({ value, label, Icon }) => (
        <Tooltip key={value} label={label}>
          <button
            type='button'
            aria-label={label}
            aria-pressed={view === value}
            className={HEADER_ICON_BUTTON_CLASS}
            onClick={() => onViewChange(value)}
          >
            <Icon aria-hidden='true' size={14} strokeWidth={1.5} />
          </button>
        </Tooltip>
      ))}
    </div>
  );
}
