import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { Download, Upload } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { runNotifiedAction } from '@/shared/runNotifiedAction';
import { useTokenImportFlow } from '../../shared/hooks';
import { exportTokens } from '../../shared/operations/importExport';

/** Whole-document file actions, shared by the List and Table header. */
export function TokensFileActions() {
  const doc = useWorkspaceDoc();
  const importFlow = useTokenImportFlow();

  return (
    <div className='flex items-center gap-1'>
      <Tooltip label='Import tokens'>
        <ToolIconButton
          className='h-[30px] w-[30px] rounded-md'
          showIndicator={false}
          icon={<Download aria-hidden='true' size={14} strokeWidth={1.5} />}
          aria-label='Import tokens'
          onClick={importFlow.begin}
        />
      </Tooltip>
      <Tooltip label='Export tokens'>
        <ToolIconButton
          className='h-[30px] w-[30px] rounded-md'
          showIndicator={false}
          icon={<Upload aria-hidden='true' size={14} strokeWidth={1.5} />}
          aria-label='Export tokens'
          onClick={() =>
            void runNotifiedAction('export tokens', () => exportTokens(doc))
          }
        />
      </Tooltip>
      {importFlow.dialog}
    </div>
  );
}
