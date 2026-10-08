import { useCallback, useState, type ReactNode } from 'react';
import type { TokenStoreImportMode } from '@repo/engine/tokens';
import { notify } from '@repo/ui-kit/feedback/notify';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import { ImportTokensDialog } from '../components/ImportTokensDialog';
import {
  formatImportSummary,
  type ImportableTokenFile,
} from '../domain/tokenFileFormats';
import {
  commitTokenImport,
  previewTokenImport,
  readTokenFile,
  type TokenImportPreview,
} from '../operations/importExport';

export interface TokenImportFlow {
  /** Ask for a file, then show the preview dialog. Wire to a menu item or button. */
  readonly begin: () => void;
  /** Render once where the flow is used. */
  readonly dialog: ReactNode;
}

interface PendingImport {
  readonly fileName: string;
  readonly file: ImportableTokenFile;
  readonly preview: TokenImportPreview;
}

/**
 * Pick → preview ("+24 tokens, 2 sets, 1 theme group") → Merge / Replace →
 * toast (spec §4.7). The accepted extensions, the classification of native,
 * standard, DTCG and Tokens Studio files, and failure reporting live here as
 * one unit so every surface that offers Import offers the same one.
 */
export function useTokenImportFlow(): TokenImportFlow {
  const doc = useWorkspaceDoc();
  const [pending, setPending] = useState<PendingImport | null>(null);

  const begin = useCallback(() => {
    void (async () => {
      const files = await pickFilesWithFeedback({
        selection: 'single',
        filters: [
          {
            label: 'Tokens',
            extensions: ['json', 'tokens'],
            mediaTypes: ['application/json'],
          },
        ],
      });
      if (!files) return;
      const read = await readTokenFile(await files[0].toFile());
      if (!read.ok) {
        notify(read.error, { severity: 'error' });
        return;
      }
      setPending({
        fileName: read.fileName,
        file: read.file,
        preview: previewTokenImport(doc, read.file),
      });
    })().catch((error: unknown) => {
      console.error('Token file selection failed', error);
      notify('Could not read the selected Token file.', { severity: 'error' });
    });
  }, [doc]);

  const choose = (mode: TokenStoreImportMode) => {
    if (pending === null) return;
    const { file, preview } = pending;
    // Closing first means a second click cannot start a second import.
    setPending(null);
    void (async () => {
      const result = await commitTokenImport(doc, file, mode);
      if (result.ok) notify(`Imported: ${formatImportSummary(preview.counts)}`);
      else notify(result.error, { severity: 'error' });
    })().catch((error: unknown) => {
      console.error('Token import failed', error);
      notify('Could not import the Token file.', { severity: 'error' });
    });
  };

  const dialog =
    pending === null ? null : (
      <ImportTokensDialog
        fileName={pending.fileName}
        preview={pending.preview}
        onMerge={() => choose('append')}
        onReplace={() => choose('replace')}
        onCancel={() => setPending(null)}
      />
    );

  return { begin, dialog };
}
