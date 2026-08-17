import { type ReactNode } from 'react';
import { Braces, Download, Replace, Upload } from '@repo/ui-kit/icons';
import type { WorkspaceDoc } from '@repo/workspace';
import { ThemeSelector } from '../../themes/components/ThemeSelector';
import { exportTokens } from '../../shared/operations/importExport';
import { useTokenImportPicker } from '../../shared/hooks';
import {
  BaseFontSizeInput,
  TokensToolbarButton,
} from './TokensWorkbenchControls';

export type TokensWorkbenchTab = 'list' | 'json';

interface TokensWorkbenchHeaderProps {
  doc: WorkspaceDoc;
  activeSetId: string | null;
  activeTab: TokensWorkbenchTab;
  surfaceBackground: string;
  /** The host's own chrome, appended after the surface's own actions. */
  trailingActions?: ReactNode;
  onActiveTabChange: (tab: TokensWorkbenchTab) => void;
  onBulkRemap: () => void;
}

export function TokensWorkbenchHeader({
  doc,
  activeSetId,
  activeTab,
  surfaceBackground,
  trailingActions,
  onActiveTabChange,
  onBulkRemap,
}: TokensWorkbenchHeaderProps) {
  // The SAME import unit the panel's tools menu drives — one file picker
  // behaviour, one trust boundary, whichever surface the user reaches it from.
  const importPicker = useTokenImportPicker();

  return (
    // `data-dialog-header` is the drag handle `Dialog` looks for. The workbench
    // has exactly one host and that host floats, so the header is always the
    // grab area — no per-host flag to keep in step with the host list.
    <div
      data-dialog-header
      className='flex shrink-0 cursor-grab items-center gap-2 rounded-t-xl border-b border-[var(--panel-separator)] px-4 py-2.5 active:cursor-grabbing'
      style={{ background: surfaceBackground }}
    >
      <span className='flex-1 text-title font-medium text-[var(--foreground)]'>
        Tokens
      </span>

      <ThemeSelector />
      <BaseFontSizeInput />
      {activeSetId ? (
        <TokensToolbarButton
          title='Bulk remap — replace paths across the active Set'
          onClick={onBulkRemap}
        >
          <Replace aria-hidden='true' size={14} />
        </TokensToolbarButton>
      ) : null}
      <TokensToolbarButton
        title={activeTab === 'list' ? 'Show JSON' : 'Show list'}
        active={activeTab === 'json'}
        onClick={() =>
          onActiveTabChange(activeTab === 'list' ? 'json' : 'list')
        }
      >
        <Braces aria-hidden='true' size={14} />
      </TokensToolbarButton>

      <span className='mx-1 h-4 w-px bg-[var(--panel-separator)]' aria-hidden />

      <input {...importPicker.inputProps} />
      <TokensToolbarButton title='Import' onClick={importPicker.open}>
        <Upload aria-hidden='true' size={14} />
      </TokensToolbarButton>
      <TokensToolbarButton
        title='Export'
        onClick={() => void exportTokens(doc)}
      >
        <Download aria-hidden='true' size={14} />
      </TokensToolbarButton>
      {trailingActions}
    </div>
  );
}
