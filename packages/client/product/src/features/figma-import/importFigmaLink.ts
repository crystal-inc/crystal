/**
 * Imports a file, page or layer of the connected Figma account by its link
 * (`designConnections.figma`). Figma counts whole-file reads, a few a month on some plans, so the
 * answer is kept: a retry never asks for it again.
 */
import type { SourceImportIR } from '@repo/engine/import';
import { IMPORT_ARCHIVE_LIMITS } from '@repo/shared';
import type { WriteSlices } from '@repo/workspace/operations';
import { createDesignToolAsk } from '@/features/design-connections/askDesignTool';
import {
  importIntoNewFile,
  type ImportIntoNewFileDeps,
  type NewFileImportResult,
} from '@/features/import-jobs/core/importIntoNewFile';
import { convertedFileImport } from '@/features/import-jobs/core/convertedFileImport';
import type { ApiClient } from '@/shared/api/client';
import { orpcErrorCode } from '@/shared/api/orpcError';
import {
  runBackgroundTask,
  type BackgroundTaskRunner,
} from '@/shared/background/runBackgroundTask';
import { receiveSourceIR } from '@/shared/background/sourceIRParts';
import { abortableWriteSlices } from '@/shared/mainThreadWriteSlices';
import {
  convertFigmaLinkTask,
  figmaPictureRefsTask,
} from './background/convertFigmaLink';
import { FigImportError, type FigImportErrorCode } from './FigImportError';

type FigmaApi = ApiClient['designConnections']['figma'];
/** What a link leads to, as the server answered it. */
export type LinkedFigmaFile = Awaited<ReturnType<FigmaApi['inspect']>>;

const ERRORS: Readonly<Record<string, FigImportErrorCode>> = {
  DESIGN_TOOL_LIMIT_REACHED: 'figma-limit',
  DESIGN_FILE_LINK_INVALID: 'figma-link',
  DESIGN_FILE_NO_ACCESS: 'figma-no-access',
  DESIGN_FILE_TOO_LARGE: 'figma-too-large',
  DESIGN_TOOL_NOT_CONNECTED: 'figma-disconnected',
  DESIGN_TOOL_UNAVAILABLE: 'figma-unavailable',
  DESIGN_IMPORT_BUSY: 'figma-unavailable',
};

const isFigmaError = (error: unknown): error is FigImportError =>
  error instanceof FigImportError;

function createAsk(atOnce: number, counted = false) {
  return createDesignToolAsk({
    atOnce,
    counted,
    errors: ERRORS,
    unavailable: 'figma-unavailable',
    isImportError: isFigmaError,
    importError: (code, cause) =>
      new FigImportError(code, String(cause), { cause }),
  });
}
/** The server reads one file of an account at a time and refuses a second. */
const askFile = createAsk(1, true);
const ask = createAsk(6);

/** What was read so far, kept for a retry. */
export interface FigmaReading {
  file?: Blob;
  readonly pictures: Map<string, Blob>;
}

/** What the user is told about a link that opens nothing. */
export function figmaLinkProblem(error: unknown): string {
  const code = orpcErrorCode(error);
  return new FigImportError(
    (code !== undefined && Object.hasOwn(ERRORS, code)
      ? ERRORS[code]
      : undefined) ?? 'figma-unavailable',
    String(error),
  ).userMessage;
}

export function importFigmaLink(
  linked: LinkedFigmaFile,
  api: FigmaApi,
  options: ImportIntoNewFileDeps,
): Promise<NewFileImportResult> {
  const reading: FigmaReading = { pictures: new Map() };
  const spec = convertedFileImport({
    source: 'figma',
    workspaceName: linked.name,
    convert: (signal) =>
      readFigmaFile(linked, api, reading, {
        signal,
        slices: abortableWriteSlices(signal),
      }),
    label: 'Import Figma file',
    isImportError: isFigmaError,
    invalidDesign: (error) =>
      new FigImportError('figma-unreadable', error.message, { cause: error }),
  });
  return importIntoNewFile(
    {
      ...spec,
      prepareFailure: (error) =>
        !isFigmaError(error) || error.code === 'figma-unreadable'
          ? spec.prepareFailure(error)
          : error.code === 'figma-too-large'
            ? 'too-large'
            : 'capture-failed',
    },
    options,
  );
}

export async function readFigmaFile(
  { key, nodeId }: Pick<LinkedFigmaFile, 'key' | 'nodeId'>,
  api: Pick<FigmaApi, 'read' | 'images' | 'image'>,
  reading: FigmaReading,
  options: {
    readonly signal: AbortSignal;
    readonly slices: Pick<WriteSlices, 'budgetMs' | 'yield'>;
    readonly runner?: Pick<BackgroundTaskRunner, 'run'>;
  },
): Promise<SourceImportIR> {
  const { signal, runner = { run: runBackgroundTask } } = options;
  const file = (reading.file ??= await askFile(
    () => api.read({ key, nodeId }, { signal }),
    signal,
  ));
  const refs = await runner.run(
    figmaPictureRefsTask,
    { file, nodeId },
    { signal },
  );
  await readPictures(
    refs.filter((ref) => !reading.pictures.has(ref)),
    key,
    api,
    reading.pictures,
    signal,
  );

  const parts = receiveSourceIR();
  const converted = await runner.run(
    convertFigmaLinkTask,
    { file, pictures: reading.pictures, nodeId },
    { signal, onPart: parts.onPart },
  );
  if (!converted.ok)
    // The converter speaks of a `.fig` file, which the user never had.
    throw new FigImportError(
      converted.code === 'limit-exceeded'
        ? 'figma-too-large'
        : 'figma-unreadable',
      converted.message,
    );
  return parts.revive(converted.ir, options.slices);
}

/**
 * Fetches pictures into `pictures`. One that cannot be read is left out, and its layer comes in
 * empty with a warning; what stands in the way of every picture ends the import.
 */
async function readPictures(
  refs: readonly string[],
  key: string,
  api: Pick<FigmaApi, 'images' | 'image'>,
  pictures: Map<string, Blob>,
  given: AbortSignal,
): Promise<void> {
  if (refs.length === 0) return;
  // What ends the import ends every read still waiting, so a retry never runs beside them.
  const stop = new AbortController();
  const signal = AbortSignal.any([given, stop.signal]);
  const { images } = await ask(() => api.images({ key }, { signal }), signal);
  let bytes = 0;
  for (const { size } of pictures.values()) bytes += size;
  try {
    await Promise.all(
      refs.map(async (ref) => {
        const ticket = Object.hasOwn(images, ref) ? images[ref] : undefined;
        if (ticket === undefined) return;
        let picture: Blob;
        try {
          picture = await ask(() => api.image({ ticket }, { signal }), signal);
        } catch (error) {
          signal.throwIfAborted();
          if (
            isFigmaError(error) &&
            ['figma-no-access', 'figma-too-large'].includes(error.code)
          )
            return;
          throw error;
        }
        bytes += picture.size;
        // Before it is kept, so a retry is refused as well.
        if (bytes > IMPORT_ARCHIVE_LIMITS.maxTotalExpandedBytes)
          throw new FigImportError(
            'figma-too-large',
            'The pictures of the file are over the limit',
          );
        pictures.set(ref, picture);
      }),
    );
  } catch (error) {
    stop.abort(error);
    throw error;
  }
}
