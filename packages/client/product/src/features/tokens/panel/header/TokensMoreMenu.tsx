import { useState } from 'react';
import { MoreHorizontal } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import {
  useActiveTokenSet,
  useTokenSetFilter,
  useTokensPanelView,
} from '@/features/editor/core/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { TokenSetJsonModal } from '@/features/tokens/json/components/TokenSetJsonModal';
import { exportTokens } from '../../shared/operations/importExport';
import { useTokenImportFlow } from '../../shared/hooks';

/**
 * The Tokens titlebar `⋯` menu (spec §4.1.1 and §11): the whole-document verbs
 * — Import, Export, JSON view. Sets and Themes live in the Table.
 *
 * Import and Export run the product's one import flow and one export path.
 * JSON view shows the Set the panel is showing: the Table's Set in Table view;
 * in List view the Set the list is narrowed to, else the Set last authored
 * into — the same answer the list itself gives.
 */
export function TokensMoreMenu() {
  const doc = useWorkspaceDoc();
  const importFlow = useTokenImportFlow();
  const { activeSetId } = useActiveTokenSet();
  const { filterSetId } = useTokenSetFilter();
  const { view } = useTokensPanelView();
  const [jsonOpen, setJsonOpen] = useState(false);

  return (
    <div className='flex'>
      <ContextMenu>
        <ContextMenu.ButtonTrigger
          label='More token options'
          className='flex h-5 w-5 items-center justify-center rounded-md text-foreground/70 hover:bg-surface-hover'
        >
          <MoreHorizontal aria-hidden size={14} />
        </ContextMenu.ButtonTrigger>
        <ContextMenu.Content>
          <ContextMenu.Item onSelect={importFlow.begin}>Import</ContextMenu.Item>
          <ContextMenu.Item onSelect={() => void exportTokens(doc)}>
            Export
          </ContextMenu.Item>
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
      {importFlow.dialog}
    </div>
  );
}
