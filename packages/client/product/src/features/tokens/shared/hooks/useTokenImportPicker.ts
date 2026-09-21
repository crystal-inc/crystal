import { useCallback } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { pickFilesWithFeedback } from '@/shared/pickFilesWithFeedback';
import { importTokens } from '../operations/importExport';

/**
 * Extensions the canonical Token store import accepts. Stated once so the two
 * surfaces cannot drift into offering different file types for the same import.
 */
export interface TokenImportPicker {
  /** Ask the user for a file — wire to a button or a menu item. */
  open: () => void;
}

/**
 * "Import a Token file the user picks" — the accepted extensions and the
 * read → validate → replace handoff to `importTokens`, as one unit.
 *
 * The Tokens panel imports from its tools menu. The hook keeps picker policy,
 * canonical import, and failure reporting in one unit rather than letting the
 * two surfaces drift apart.
 */
export function useTokenImportPicker(): TokenImportPicker {
  const doc = useWorkspaceDoc();
  return {
    open: useCallback(() => {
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
        const result = await importTokens(doc, await files[0].toFile());
        if (!result.ok) notify(result.error, { error: true });
      })().catch((error: unknown) => {
        console.error('Token file selection failed', error);
        notify('Could not read the selected Token file.', { error: true });
      });
    }, [doc]),
  };
}
