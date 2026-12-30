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
import type { ApiClient } from '@/shared/api/client';
import { orpcErrorCode } from '@/shared/api/orpcError';
import { createTaskLimit } from '@/shared/createTaskLimit';
import { HtmlImportError, type HtmlImportErrorCode } from '../HtmlImportError';
import { convertDesign } from '../core/importHtmlDesign';
import { joinDesigns, type PlacedDesign } from '../core/joinDesigns';
import { paperFileTokens, paperFrameToHtml } from './paperFrameToHtml';

type PaperApi = ApiClient['designConnections']['paper'];
type PaperFile = Awaited<ReturnType<PaperApi['open']>>;
type PaperFrame = NonNullable<PaperFile['pages'][number]['frames']>[number];

export interface PaperFileChoice {
  /** The file's id, or a link copied in Paper. */
  readonly file: string;
  /** Unknown for a link: Paper is asked before the new file is made. */
  readonly name: string | null;
}

/** Paper takes seconds to answer; more at a time the server refuses. */
const readLimit = createTaskLimit(6);
/** Measured on the page's own thread. */
const convertLimit = createTaskLimit(1);
/** How long to wait before asking again, each time Paper or the server could not answer. */
const RETRY_MS = [1_000, 3_000, 10_000];

const ERRORS: Readonly<Record<string, HtmlImportErrorCode>> = {
  DESIGN_TOOL_LIMIT_REACHED: 'paper-limit',
  DESIGN_FILE_NO_ACCESS: 'paper-no-access',
  DESIGN_FILE_LINK_INVALID: 'paper-no-access',
  DESIGN_FILE_EDIT_ACCESS_REQUIRED: 'paper-edit-access',
  DESIGN_FILE_TOO_LARGE: 'limit-exceeded',
  DESIGN_TOOL_NOT_CONNECTED: 'paper-disconnected',
  DESIGN_TOOL_UNAVAILABLE: 'paper-unavailable',
  DESIGN_IMPORT_BUSY: 'paper-unavailable',
};

/** What no other frame of the file would get past either. */
const ENDS_FILE: ReadonlySet<HtmlImportErrorCode> = new Set([
  'paper-disconnected',
  'paper-unavailable',
  'paper-edit-access',
]);

/** One answer of Paper's, asked again while it is only out of reach. */
export async function askPaper<T>(
  ask: () => Promise<T>,
  signal: AbortSignal,
  waits: readonly number[] = RETRY_MS,
): Promise<T> {
  for (let tries = 0; ; tries += 1) {
    try {
      return await readLimit(ask, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof HtmlImportError) throw error;
      const known = orpcErrorCode(error);
      // A lost connection carries no code of the feature's.
      const code =
        (known !== undefined && Object.hasOwn(ERRORS, known)
          ? ERRORS[known]
          : undefined) ?? 'paper-unavailable';
      if (code !== 'paper-unavailable' || tries >= waits.length)
        throw new HtmlImportError(code, String(error), { cause: error });
      await pause(waits[tries]!, signal);
    }
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });
}

/** What was read so far, kept for a retry. */
interface Reading {
  file?: PaperFile;
  readonly pages: Map<string, { frames: PaperFrame[]; unlisted: number }>;
  readonly code: Map<string, string>;
}

export async function importPaperFile(
  { file, name }: PaperFileChoice,
  api: PaperApi,
  options: ImportIntoNewFileDeps,
): Promise<NewFileImportResult> {
  const reading: Reading = { pages: new Map(), code: new Map() };
  let left = { limited: false, frames: 0 };
  const workspaceName =
    name ??
    (reading.file = await askPaper(
      () => api.open({ file }),
      options.hosted?.runtime.scope.signal ?? new AbortController().signal,
      [],
    )).name;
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
      left = { limited, frames: imported };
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
            `Paper's usage limit ran out, so only part of this file was imported (${left.frames} ${left.frames === 1 ? 'frame' : 'frames'}).`,
            { severity: 'warning', durationMs: 20_000, dismissible: true },
          );
        return warnings;
      },
    },
    options,
  );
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
      const drawShader = /paper(?:-design\/|:)shaders/.test(jsx)
        ? (await import('./paperShaders')).paperShaderProgram
        : undefined;
      const ir = await convertLimit(
        () =>
          convertDesign(
            paperFrameToHtml({ ...frame, jsx }, tokens, drawShader),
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
