import { useRef, useState } from 'react';
import { MoreHorizontal } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import {
  useActiveTokenSet,
  useTokenSetFilter,
} from '@/features/editor/core/tokens';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { TokenSetJsonModal } from '@/features/tokens/json/components/TokenSetJsonModal';
import { ManageTokenThemesModal } from '@/features/tokens/themes/components/ManageTokenThemesModal';
import { exportTokens } from '../../shared/operations/importExport';
import { useTokenImportFlow } from '../../shared/hooks';
import { ManageSetsDialog } from '../manage/ManageSetsDialog';

type Anchor = { x: number; y: number };

/**
 * The Tokens titlebar `⋯` menu (spec §4.1.1 and §11): the whole-document verbs
 * — Import, Export, JSON view — and the temporary homes of Set and Theme
 * management until the Table view ships.
 *
 * Import and Export run the product's one import flow and one export path.
 * JSON view shows the Set the list is narrowed to, else the Set last authored
 * into — the same answer the list itself gives.
 */
export function TokensMoreMenu() {
  const doc = useWorkspaceDoc();
  const importFlow = useTokenImportFlow();
  const { activeSetId } = useActiveTokenSet();
  const { filterSetId } = useTokenSetFilter();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [themesOpen, setThemesOpen] = useState(false);
  const [setsOpen, setSetsOpen] = useState(false);
  const [setsAnchor, setSetsAnchor] = useState<Anchor | undefined>(undefined);

  /** Opens Manage sets hanging just below the titlebar actions. */
  const openSets = () => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    setSetsAnchor(rect ? { x: rect.left, y: rect.bottom + 6 } : undefined);
    setSetsOpen(true);
  };

  return (
    <div ref={wrapperRef} className='flex'>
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
          <ContextMenu.Separator />
          <ContextMenu.Item onSelect={openSets}>Manage sets</ContextMenu.Item>
          <ContextMenu.Item onSelect={() => setThemesOpen(true)}>
            Manage themes
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu>
      <TokenSetJsonModal
        open={jsonOpen}
        setId={filterSetId ?? activeSetId}
        onClose={() => setJsonOpen(false)}
      />
      <ManageTokenThemesModal
        open={themesOpen}
        onClose={() => setThemesOpen(false)}
      />
      <ManageSetsDialog
        open={setsOpen}
        anchor={setsAnchor}
        onClose={() => setSetsOpen(false)}
      />
      {importFlow.dialog}
    </div>
  );
}
