/**
 * Imports a whole file of the connected Paper account (`designConnections.paper`). Paper counts
 * what an account reads, so frames are read one at a time and kept: a retry reads only what is
 * missing, and what was read before the account's limit ended is imported.
 */
import type { ImportWarning } from '@repo/engine/import';
import { notify } from '@repo/ui-kit/feedback/notify';
import {
  importIntoNewFile,
  type ImportIntoNewFileDeps,
  type NewFileImportResult,
} from '@/features/import-jobs/core/importIntoNewFile';
import { convertedFileImport } from '@/features/import-jobs/core/convertedFileImport';
import { createTaskLimit } from '@/shared/createTaskLimit';
import { HtmlImportError, type HtmlImportErrorCode } from '../HtmlImportError';
import { convertDesign } from '../core/importHtmlDesign';
import { joinDesigns, type PlacedDesign } from '../core/joinDesigns';
import { askPaper } from './askPaper';
import { drawPaperShaders } from './drawPaperShaders';
import { paperFileTokens, paperFrameToHtml } from './paperFrameToHtml';
import type {
  PaperApi,
  PaperFile,
  PaperFrame,
  PaperOutline,
  PaperPageFrames,
} from './readPaperOutline';

export interface PaperFileChoice {
  /** The file's id, or a link copied in Paper. */
  readonly file: string;
  /** Unknown for a link: Paper is asked before the new file is made. */
  readonly name: string | null;
  /** Where it is known already, so that Paper is not asked, and does not count, twice. */
  readonly outline?: PaperOutline;
}

/** Measured on the page's own thread. */
const convertLimit = createTaskLimit(1);

/** What no other frame of the file would get past either. */
const ENDS_FILE: ReadonlySet<HtmlImportErrorCode> = new Set([
  'paper-disconnected',
  'paper-unavailable',
  'paper-edit-access',
]);

/** What was read so far, kept for a retry. */
interface Reading {
  file?: PaperFile;
  readonly pages: Map<string, PaperPageFrames>;
  readonly code: Map<string, string>;
}

export async function importPaperFile(
  { file, name, outline }: PaperFileChoice,
  api: PaperApi,
  options: ImportIntoNewFileDeps,
): Promise<NewFileImportResult> {
  const reading: Reading = {
    file: outline?.file,
    pages: new Map(outline?.pages),
    code: new Map(),
  };
  let left = { limited: false, frames: 0, of: 0 };
  const signal =
    options.hosted?.runtime.scope.signal ?? new AbortController().signal;
  const workspaceName =
    name ??
    (reading.file = await askPaper(() => api.open({ file }), signal, [])).name;
  if (outline) await readFirstFrame(outline, api, reading, signal);
  const spec = convertedFileImport({
    source: 'paper',
    workspaceName,
    convert: async (signal) => {
      const { ir, limited, imported } = await readPaperFile(
        file,
        api,
        reading,
        signal,
      );
      left = {
        limited,
        frames: imported,
        of: [...reading.pages.values()].reduce(
          (sum, { frames }) => sum + frames.length,
          0,
        ),
      };
      return ir;
    },
    label: 'Import Paper',
    isImportError: (error) => error instanceof HtmlImportError,
    invalidDesign: (error) =>
      new HtmlImportError('invalid-design', error.message, { cause: error }),
  });
  return importIntoNewFile(
    {
      ...spec,
      prepareFailure: (error) =>
        error instanceof HtmlImportError && error.code.startsWith('paper-')
          ? 'capture-failed'
          : spec.prepareFailure(error),
      write: async (...args) => {
        const warnings = await spec.write(...args);
        if (left.limited)
          notify(
            `Paper's limit ran out: ${left.frames} of ${left.of} frames of “${workspaceName}” were imported.`,
            // Reading takes minutes, so the user may be elsewhere when it ends.
            { severity: 'warning', durationMs: 0, dismissible: true },
          );
        return warnings;
      },
    },
    options,
  );
}

/**
 * Reads one frame before the new file is made, where an account's calls may be used up: then the
 * import is refused with its reason, rather than leaving an empty file.
 */
async function readFirstFrame(
  { file, pages }: PaperOutline,
  api: PaperApi,
  reading: Reading,
  signal: AbortSignal,
) {
  const first = [...pages.values()].flatMap(({ frames }) => frames)[0];
  if (!first) return;
  try {
    const { jsx } = await askPaper(
      () => api.frame({ id: file.id, nodeId: first.id }, { signal }),
      signal,
    );
    reading.code.set(first.id, jsx);
  } catch (error) {
    if (
      error instanceof HtmlImportError &&
      (error.code === 'paper-limit' || ENDS_FILE.has(error.code))
    )
      throw error;
    // This frame alone cannot be read: the import leaves it out.
  }
}

export async function readPaperFile(
  link: string,
  api: PaperApi,
  reading: Reading,
  given: AbortSignal,
) {
  // What ends the import ends every read still waiting, so a retry never runs beside them.
  const stop = new AbortController();
  const signal = AbortSignal.any([given, stop.signal]);
  try {
    return await readPages(link, api, reading, signal);
  } catch (error) {
    stop.abort(error);
    throw error;
  }
}

async function readPages(
  link: string,
  api: PaperApi,
  reading: Reading,
  signal: AbortSignal,
) {
  /** Why nothing more is asked: the account's limit, or what stands in the way of the whole file. */
  let ended: HtmlImportError | null = null;
  const ask = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await askPaper(() => {
        // Asked again once its turn comes: it may have ended meanwhile.
        if (ended) throw ended;
        return call();
      }, signal);
    } catch (error) {
      if (
        error instanceof HtmlImportError &&
        (error.code === 'paper-limit' || ENDS_FILE.has(error.code))
      )
        ended ??= error;
      throw error;
    }
  };
  const file = (reading.file ??= await ask(() =>
    api.open({ file: link }, { signal }),
  ));
  const tokens = paperFileTokens(file.tokens);
  const warnings: ImportWarning[] = [];
  let firstFailure: unknown = null;
  let imported = 0;

  /** The answer, or null once the account's limit ended: what was read by then is enough. */
  const withinLimit = async <T>(call: () => Promise<T>): Promise<T | null> => {
    try {
      return await ask(call);
    } catch (error) {
      if (error instanceof HtmlImportError && error.code === 'paper-limit')
        return null;
      throw error;
    }
  };

  const design = async (
    page: string,
    frame: PaperFrame,
  ): Promise<PlacedDesign[]> => {
    const lost = (error: unknown): PlacedDesign[] => {
      firstFailure ??= error;
      warnings.push({
        feature: 'Frame',
        reason: `"${frame.name}" on "${page}" was left out: ${String(error)}`,
      });
      return [];
    };
    try {
      const jsx =
        reading.code.get(frame.id) ??
        (await withinLimit(() =>
          api.frame({ id: file.id, nodeId: frame.id }, { signal }),
        ).then((answer) => answer?.jsx));
      if (jsx === undefined) return lost(ended);
      reading.code.set(frame.id, jsx);
      const ir = await convertLimit(
        async () =>
          convertDesign(
            await drawPaperShaders(
              jsx,
              (drawShader) =>
                paperFrameToHtml({ ...frame, jsx }, tokens, drawShader),
              signal,
            ),
            frame.name || 'Frame',
            signal,
          ),
        signal,
      );
      imported += 1;
      return [{ ir, x: frame.x, y: frame.y }];
    } catch (error) {
      signal.throwIfAborted();
      // One frame that cannot be read, or is gone since, never costs the others.
      if (error instanceof HtmlImportError && !ENDS_FILE.has(error.code))
        return lost(error);
      throw error;
    }
  };

  const pages = await Promise.all(
    file.pages.map(async (page) => {
      const listed =
        reading.pages.get(page.id) ??
        (page.frames
          ? { frames: page.frames, unlisted: 0 }
          : await withinLimit(() =>
              api.page({ id: file.id, pageId: page.id }, { signal }),
            ));
      if (!listed) {
        warnings.push({
          feature: 'Page',
          reason: `"${page.name}" was left out: Paper's limit is used up`,
        });
        return { name: page.name, designs: [] };
      }
      reading.pages.set(page.id, listed);
      if (listed.unlisted > 0)
        warnings.push({
          feature: 'Frame',
          reason: `Paper did not name ${listed.unlisted} layers of "${page.name}"`,
        });
      const designs = await Promise.all(
        listed.frames.map((frame) => design(page.name, frame)),
      );
      return { name: page.name, designs: designs.flat() };
    }),
  );
  if (pages.every(({ designs }) => designs.length === 0))
    throw (
      ended ??
      firstFailure ??
      new HtmlImportError('paper-empty', 'no frame in the file')
    );
  const ir = joinDesigns(pages);
  return {
    ir: { ...ir, warnings: [...warnings, ...ir.warnings] },
    /** Paper stopped answering before everything was read. */
    limited: ended !== null,
    imported,
  };
}
