import { useRef, type ChangeEvent, type ReactNode } from 'react';
import type { ImportReport } from '@repo/engine/variables';
import { Braces, Download, Replace, Upload } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import type { WorkspaceDoc } from '@repo/workspace';
import { ModeSelector } from '../../modes/components/ModeSelector';
import {
  exportVariables,
  importVariables,
} from '../../shared/operations/importExport';
import {
  BaseFontSizeInput,
  VariablesToolbarButton,
} from './VariablesWorkbenchControls';

export type VariablesWorkbenchTab = 'list' | 'json';

interface VariablesWorkbenchHeaderProps {
  doc: WorkspaceDoc;
  activeSetId: string | null;
  activeTab: VariablesWorkbenchTab;
  draggable: boolean;
  surfaceBackground: string;
  trailingActions?: ReactNode;
  onActiveTabChange: (tab: VariablesWorkbenchTab) => void;
  onBulkRemap: () => void;
  onImportReport: (report: ImportReport) => void;
}

export function VariablesWorkbenchHeader({
  doc,
  activeSetId,
  activeTab,
  draggable,
  surfaceBackground,
  trailingActions,
  onActiveTabChange,
  onBulkRemap,
  onImportReport,
}: VariablesWorkbenchHeaderProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const result = await importVariables(doc, file);
    if (!result.ok) {
      alert(result.error);
      return;
    }
    if (result.report.skipped.length > 0 || result.report.migrated.length > 0) {
      onImportReport(result.report);
    }
  };

  return (
    <div
      data-dialog-header={draggable ? '' : undefined}
      className={cn(
        'flex shrink-0 items-center gap-2 border-b border-[var(--panel-separator)] px-4 py-2.5',
        draggable && 'cursor-grab rounded-t-xl active:cursor-grabbing',
      )}
      style={{ background: surfaceBackground }}
    >
      <span className='flex-1 text-title font-medium text-[var(--foreground)]'>
        Variables
      </span>

      <ModeSelector />
      <BaseFontSizeInput />
      {activeSetId ? (
        <VariablesToolbarButton
          title='Bulk remap — replace paths across the active set'
          onClick={onBulkRemap}
        >
          <Replace aria-hidden='true' size={14} />
        </VariablesToolbarButton>
      ) : null}
      <VariablesToolbarButton
        title={activeTab === 'list' ? 'Show JSON' : 'Show list'}
        active={activeTab === 'json'}
        onClick={() =>
          onActiveTabChange(activeTab === 'list' ? 'json' : 'list')
        }
      >
        <Braces aria-hidden='true' size={14} />
      </VariablesToolbarButton>

      <span className='mx-1 h-4 w-px bg-[var(--panel-separator)]' aria-hidden />

      <input
        ref={fileInputRef}
        type='file'
        accept='.json,.tokens,.tokens.json'
        className='hidden'
        onChange={(event) => void handleImport(event)}
      />
      <VariablesToolbarButton
        title='Import'
        onClick={() => fileInputRef.current?.click()}
      >
        <Upload aria-hidden='true' size={14} />
      </VariablesToolbarButton>
      <VariablesToolbarButton
        title='Export'
        onClick={() => void exportVariables(doc)}
      >
        <Download aria-hidden='true' size={14} />
      </VariablesToolbarButton>
      {trailingActions}
    </div>
  );
}
