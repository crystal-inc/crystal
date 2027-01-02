/**
 * The background task that turns a `.fig` file into the source IR: parse the
 * archive, build the tree and the component library, lower every canvas, and
 * hand the IR back with its nodes in parts and its buffers moved
 * (`sendSourceIR`). The caller rebuilds the text bodies in slices.
 *
 * A `FigImportError` is answered, not thrown: a thrown error crosses the
 * worker as its name and message only, and the caller needs its code.
 *
 * The worker imports this module: it must not import the runner.
 */
import type { SourceImportIRTransfer } from '@repo/engine/import';
import {
  defineBackgroundTask,
  type BackgroundTaskContext,
  type BackgroundTaskResult,
} from '@/shared/background/backgroundTask';
import {
  sendSourceIR,
  type SourceIRNodesPart,
} from '@/shared/background/sourceIRParts';
import { buildTree, type FigmaTreeNode } from '../buildTree';
import { buildComponentLibrary } from '../convertNode';
import { convertFigmaTreeToSourceIR } from '../convertToSourceIR';
import { FigImportError, type FigImportErrorCode } from '../FigImportError';
import { parseFigFile, type ParsedFigFile } from '../parseFigFile';

export type ConvertFigFileResult =
  | { readonly ok: true; readonly ir: SourceImportIRTransfer }
  | {
      readonly ok: false;
      readonly code: FigImportErrorCode;
      readonly message: string;
    };

type Emit = BackgroundTaskContext<SourceIRNodesPart>['emit'];

/** Whether Figma shows a canvas to people: a page, not where it keeps used components. */
export const isShownCanvas = ({ type, node }: FigmaTreeNode): boolean =>
  type === 'CANVAS' && node.internalOnly !== true;

/**
 * Converts what `read` answers, a `.fig` file or a file of Figma's API read as one. Only the
 * canvases `wanted` become pages; components are found on all of them.
 */
export async function convertParsedFig(
  read: () => Promise<ParsedFigFile>,
  emit: Emit,
  wanted: (canvas: FigmaTreeNode) => boolean = () => true,
): Promise<BackgroundTaskResult<ConvertFigFileResult>> {
  try {
    const { nodeChanges, blobs, zipImages, warnings = [] } = await read();
    const tree = buildTree(nodeChanges);
    // The tree's root is the DOCUMENT; its CANVAS children are the pages.
    const canvasNodes = tree.children.filter((c) => c.type === 'CANVAS');
    const pages = canvasNodes.filter(wanted);
    if (pages.length === 0)
      throw new FigImportError('no-pages', 'No pages found in .fig file');
    // One component library across every canvas, so an instance on one page
    // resolves a component kept on another (Figma's "Internal Only" canvas).
    const ir = convertFigmaTreeToSourceIR(
      pages,
      blobs,
      zipImages,
      buildComponentLibrary(canvasNodes),
    );
    const sent = sendSourceIR(
      { ...ir, warnings: [...warnings, ...ir.warnings] },
      emit,
    );
    return { output: { ok: true, ir: sent.ir }, transfer: sent.transfer };
  } catch (error) {
    if (!(error instanceof FigImportError)) throw error;
    return {
      output: { ok: false, code: error.code, message: error.message },
    };
  }
}

/** Pictures fetched for a design that came without them, as a `.fig` file has them. */
export async function pictureBytes(
  pictures: ReadonlyMap<string, Blob>,
): Promise<Map<string, Uint8Array>> {
  const bytes = new Map<string, Uint8Array>();
  for (const [name, picture] of pictures)
    bytes.set(name, new Uint8Array(await picture.arrayBuffer()));
  return bytes;
}

export const convertFigFileTask = defineBackgroundTask<
  ArrayBuffer,
  ConvertFigFileResult,
  SourceIRNodesPart
>({
  name: 'figma-import/convert-fig-file',
  readsWholeDocument: true,
  run: (bytes, { emit }) => convertParsedFig(() => parseFigFile(bytes), emit),
});
