import { Download, Upload } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { HEADER_ICON_BUTTON_CLASS_NAME } from '@/shared/app-shell/controls/headerButton';
import { runNotifiedAction } from '@/shared/runNotifiedAction';
import { useTokenImportFlow } from '../../shared/hooks';
import { exportTokens } from '../../shared/operations/importExport';

/** Whole-document file actions, shared by the List and Table header. */
export function TokensFileActions() {
  const doc = useWorkspaceDoc();
  const importFlow = useTokenImportFlow();

  return (
    <>
      <Tooltip label='Import tokens'>
        <button
          type='button'
          aria-label='Import tokens'
          onClick={importFlow.begin}
          className={HEADER_ICON_BUTTON_CLASS_NAME}
        >
          <Download aria-hidden='true' size={14} strokeWidth={1.5} />
        </button>
      </Tooltip>
      <Tooltip label='Export tokens'>
        <button
          type='button'
          aria-label='Export tokens'
          onClick={() =>
            void runNotifiedAction('export tokens', () => exportTokens(doc))
          }
          className={HEADER_ICON_BUTTON_CLASS_NAME}
        >
          <Upload aria-hidden='true' size={14} strokeWidth={1.5} />
        </button>
      </Tooltip>
      {importFlow.dialog}
    </>
  );
}
