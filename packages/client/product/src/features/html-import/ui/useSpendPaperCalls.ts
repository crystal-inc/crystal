import { useState } from 'react';
import { apiClient } from '@/shared/api/client';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import { HtmlImportError } from '../HtmlImportError';
import type { PaperFileChoice } from '../paper/importPaperFile';
import { readPaperOutline, type PaperOutline } from '../paper/readPaperOutline';

/** What Paper's free plan has: https://paper.design/pricing. */
const FREE_CALLS = 100;
/** Opening a file costs calls too, so more files than this are not opened only to be counted. */
const MAX_COUNTED = 10;
/** What a file nobody looked into costs at least: opening it, and one frame. */
const LEAST_CALLS = 2;

const framesIn = ({ pages }: PaperOutline) =>
  [...pages.values()].reduce((sum, { frames }) => sum + frames.length, 0);

/**
 * Asks before an import spends the few calls a week of Paper's free plan: one for each frame.
 * Answers what to import, with what it learned on the way so that no call is spent twice, or null
 * when the user would rather not. Throws the importer's error for a file Paper does not open.
 */
export function useSpendPaperCalls() {
  const { confirm, element } = useConfirmDialog();
  // For one window only: by the next one a file may have changed in Paper.
  const [outlines] = useState(() => new Map<string, PaperOutline>());

  const ask = async (
    files: readonly Readonly<{ id: string; name: string }>[],
  ): Promise<readonly PaperFileChoice[] | null> => {
    if (files.length <= MAX_COUNTED)
      await Promise.all(
        files.map(async ({ id, name }) => {
          if (outlines.has(id)) return;
          try {
            outlines.set(
              id,
              await readPaperOutline(
                id,
                apiClient.designConnections.paper,
                new AbortController().signal,
              ),
            );
          } catch (error) {
            if (files.length === 1 || !(error instanceof HtmlImportError))
              throw error;
            // Which of them it is, so the user can leave it out.
            throw Object.assign(new Error(error.message, { cause: error }), {
              userMessage: `“${name}”: ${error.userMessage}`,
            });
          }
        }),
      );
    const choices = files.map(({ id, name }) => ({
      file: id,
      name,
      outline: outlines.get(id),
    }));
    const calls = choices.reduce(
      (sum, { outline }) => sum + (outline ? framesIn(outline) : LEAST_CALLS),
      0,
    );
    const counted = `${choices.every(({ outline }) => outline) ? 'about' : 'at least'} ${calls} Paper ${calls === 1 ? 'call' : 'calls'}`;
    const agreed = await confirm({
      title:
        files.length === 1
          ? `Import “${files[0]!.name}”?`
          : `Import ${files.length} files?`,
      message:
        calls > FREE_CALLS
          ? `This needs ${counted}. Paper's free plan has ${FREE_CALLS} a week, so only part will be imported.`
          : `This uses ${counted}. Paper's free plan has ${FREE_CALLS} a week. If they run out, only part is imported.`,
      confirmLabel: 'Import',
    });
    return agreed ? choices : null;
  };

  return { ask, element };
}
