import { useRef, type ChangeEvent } from 'react';
import { Braces, Download, Replace, Upload } from '@repo/ui-kit/icons';
import type { WorkspaceDoc } from '@repo/workspace';
import { ThemeSelector } from '../../themes/components/ThemeSelector';
import {
  exportTokens,
  importTokens,
} from '../../shared/operations/importExport';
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
  onActiveTabChange: (tab: TokensWorkbenchTab) => void;
  onBulkRemap: () => void;
}

export function TokensWorkbenchHeader({
  doc,
  activeSetId,
  activeTab,
  surfaceBackground,
  onActiveTabChange,
  onBulkRemap,
}: TokensWorkbenchHeaderProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const result = await importTokens(doc, file);
    if (!result.ok) alert(result.error);
  };

  return (
    <div
      className='flex shrink-0 items-center gap-2 border-b border-[var(--panel-separator)] px-4 py-2.5'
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

      <input
        ref={fileInputRef}
        type='file'
        accept='.json,.tokens,.tokens.json'
        className='hidden'
        onChange={(event) => void handleImport(event)}
      />
      <TokensToolbarButton
        title='Import'
        onClick={() => fileInputRef.current?.click()}
      >
        <Upload aria-hidden='true' size={14} />
      </TokensToolbarButton>
      <TokensToolbarButton
        title='Export'
        onClick={() => void exportTokens(doc)}
      >
        <Download aria-hidden='true' size={14} />
      </TokensToolbarButton>
    </div>
  );
}
