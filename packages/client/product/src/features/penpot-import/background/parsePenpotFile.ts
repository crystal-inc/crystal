/**
 * The background task that reads a `.penpot` archive: unzip, inflate and
 * check every file, page and shape. Only the parse moves: the conversion
 * measures text through `document.createElement('canvas')`, so it stays on
 * the editor's thread.
 *
 * A `PenpotImportError` is answered, not thrown: a thrown error crosses the
 * worker as its name and message only, and the caller needs its code.
 *
 * The worker imports this module: it must not import the runner.
 */
import { defineBackgroundTask } from '@/shared/background/backgroundTask';
import {
  PenpotImportError,
  type PenpotImportErrorCode,
} from '../PenpotImportError';
import { parsePenpotFile, type ParsedPenpotFile } from '../parsePenpotFile';

export type ParsePenpotFileResult =
  | { readonly ok: true; readonly parsed: ParsedPenpotFile }
  | {
      readonly ok: false;
      readonly code: PenpotImportErrorCode;
      readonly message: string;
    };

export const parsePenpotFileTask = defineBackgroundTask<
  ArrayBuffer,
  ParsePenpotFileResult
>({
  name: 'penpot-import/parse-penpot-file',
  readsWholeDocument: true,
  async run(bytes) {
    try {
      return { output: { ok: true, parsed: await parsePenpotFile(bytes) } };
    } catch (error) {
      if (!(error instanceof PenpotImportError)) throw error;
      return {
        output: { ok: false, code: error.code, message: error.message },
      };
    }
  },
});
