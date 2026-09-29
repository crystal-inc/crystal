import { SegmentedControl } from '@repo/ui-kit/inputs/SegmentedControl';
import type { TokensPanelViewMode } from '@/features/editor/core/tokens';

/**
 * List | Table — the Tokens panel's first header row (spec §4.1.2, §6). Only
 * the segment: the primary "+ Token" ends the search row of either view.
 */
export function TokensViewSwitch({
  view,
  onViewChange,
}: {
  readonly view: TokensPanelViewMode;
  readonly onViewChange: (view: TokensPanelViewMode) => void;
}) {
  return (
    <div role='group' aria-label='View' className='w-[148px]'>
      <SegmentedControl<TokensPanelViewMode>
        value={view}
        onChange={onViewChange}
        options={[
          { value: 'list', content: 'List' },
          { value: 'table', content: 'Table' },
        ]}
      />
    </div>
  );
}
