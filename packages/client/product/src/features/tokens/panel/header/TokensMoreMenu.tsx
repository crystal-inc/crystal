import { useState } from 'react';
import { MoreHorizontal } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import {
  useActiveTokenSet,
  useTokenSetFilter,
  useTokensPanelView,
} from '@/features/editor/core/tokens';
import { TokenSetJsonModal } from '@/features/tokens/json/components/TokenSetJsonModal';

/**
 * The Tokens panel's `⋯` menu owns JSON view. Import/Export live beside
 * List/Table; Sets and Themes live in the Table.
 * JSON view shows the Set the panel is showing: the Table's Set in Table view;
 * in List view the Set the list is narrowed to, else the Set last authored
 * into: the same answer the list itself gives.
 */
export function TokensMoreMenu() {
  const { activeSetId } = useActiveTokenSet();
  const { filterSetId } = useTokenSetFilter();
  const { view } = useTokensPanelView();
  const [jsonOpen, setJsonOpen] = useState(false);

  return (
    <div className='flex'>
      <ContextMenu>
        <ContextMenu.ButtonTrigger
          label='More token options'
          className='flex h-6 w-6 items-center justify-center rounded-[6px] text-app-label-muted transition-colors hover:bg-app-control-hover hover:text-foreground'
        >
          <MoreHorizontal aria-hidden size={14} />
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={() => setJsonOpen(true)}>
            JSON view
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
      <TokenSetJsonModal
        open={jsonOpen}
        setId={view === 'table' ? activeSetId : (filterSetId ?? activeSetId)}
        onClose={() => setJsonOpen(false)}
      />
    </div>
  );
}
