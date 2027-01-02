/**
 * Imports a file, page or layer of the connected Figma account by its link
 * (`designConnections.figma`). Figma counts whole-file reads, a few a month on some plans, so the
 * answer is kept: a retry never asks for it again.
 */
import type { SourceImportIR } from '@repo/engine/import';
import type { WriteSlices } from '@repo/workspace/operations';
import {
  createDesignToolAsk,
  designToolError,
} from '@/features/design-connections/askDesignTool';
import {
  importIntoNewFile,
  type ImportIntoNewFileDeps,
  type NewFileImportResult,
} from '@/features/import-jobs/core/importIntoNewFile';
import { convertedFileImport } from '@/features/import-jobs/core/convertedFileImport';
import type { ApiClient } from '@/shared/api/client';
import {
  runBackgroundTask,
  type BackgroundTaskRunner,
} from '@/shared/background/runBackgroundTask';
import { abortableWriteSlices } from '@/shared/mainThreadWriteSlices';
import {
  convertFigmaLinkTask,
  figmaPictureRefsTask,
} from './background/convertFigmaLink';
import { runFigConversion } from './background/runFigConversion';
import { FigImportError, type FigImportErrorCode } from './FigImportError';
import { fetchPictures } from './fetchPictures';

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
export const figmaLinkProblem = (error: unknown): string =>
  new FigImportError(
    designToolError(ERRORS, error) ?? 'figma-unavailable',
    String(error),
  ).userMessage;

export function importFigmaLink(
  linked: LinkedFigmaFile,
  api: FigmaApi,
  options: ImportIntoNewFileDeps,
): Promise<NewFileImportResult> {
  const reading: FigmaReading = { pictures: new Map() };
  return importIntoNewFile(
    convertedFileImport({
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
    }),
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
  const { signal, slices, runner = { run: runBackgroundTask } } = options;
  const file = (reading.file ??= await askFile(
    () => api.read({ key, nodeId }, { signal }),
    signal,
  ));
  const refs = await runner.run(
    figmaPictureRefsTask,
    { file, nodeId },
    { signal },
  );
  const missing = refs.filter((ref) => !reading.pictures.has(ref));
  if (missing.length > 0) {
    const { images } = await ask(() => api.images({ key }, { signal }), signal);
    await fetchPictures(
      missing.filter((ref) => Object.hasOwn(images, ref)),
      reading.pictures,
      {
        read: (ref, signal) => readPicture(images[ref]!, api, signal),
        tooLarge: 'figma-too-large',
        signal,
      },
    );
  }
  return runFigConversion(
    convertFigmaLinkTask,
    { file, pictures: reading.pictures, nodeId },
    {
      signal,
      runner,
      slices,
      failed: (code) =>
        code === 'limit-exceeded' ? 'figma-too-large' : 'figma-unreadable',
    },
  );
}

/** Null for one that cannot be read; what stands in the way of every picture is thrown. */
async function readPicture(
  ticket: string,
  api: Pick<FigmaApi, 'image'>,
  signal: AbortSignal,
): Promise<Blob | null> {
  try {
    return await ask(() => api.image({ ticket }, { signal }), signal);
  } catch (error) {
    signal.throwIfAborted();
    if (
      isFigmaError(error) &&
      ['figma-no-access', 'figma-too-large'].includes(error.code)
    )
      return null;
    throw error;
  }
}
