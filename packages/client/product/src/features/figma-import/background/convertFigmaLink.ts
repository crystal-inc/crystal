/**
 * The background work of an import by link, over the file as Figma's API answered it: first which
 * pictures it uses, so only those are fetched, then its conversion with them. The answer can hold
 * a hundred megabytes of JSON, so it is parsed only here.
 *
 * The worker imports this module: it must not import the runner.
 */
import { defineBackgroundTask } from '@/shared/background/backgroundTask';
import type { SourceIRNodesPart } from '@/shared/background/sourceIRParts';
import { FigImportError } from '../FigImportError';
import type { ApiFile, ApiNode } from '../link/figmaApiTypes';
import { figmaFileToParsedFig, pathTo } from '../link/figmaFileToParsedFig';
import { convertParsedFig, type ConvertFigFileResult } from './convertFigFile';

export const figmaPictureRefsTask = defineBackgroundTask<
  Pick<ConvertFigmaLinkInput, 'file' | 'nodeId'>,
  readonly string[]
>({
  name: 'figma-import/figma-picture-refs',
  async run({ file, nodeId }) {
    const refs = new Set<string>();
    let text = await file.text();
    // For one layer Figma also answers the layers around it and the components it uses.
    if (nodeId !== null)
      try {
        const way = pathTo(readJson(text).document, nodeId);
        text = JSON.stringify(way?.at(-1) ?? null);
      } catch {
        // The conversion reads it next and says what is wrong.
        return { output: [] };
      }
    for (const [, ref] of text.matchAll(/"imageRef"\s*:\s*"([^"\\]+)"/g))
      refs.add(ref!);
    return { output: [...refs] };
  },
});

export interface ConvertFigmaLinkInput {
  readonly file: Blob;
  readonly pictures: ReadonlyMap<string, Blob>;
  readonly nodeId: string | null;
}

export const convertFigmaLinkTask = defineBackgroundTask<
  ConvertFigmaLinkInput,
  ConvertFigFileResult,
  SourceIRNodesPart
>({
  name: 'figma-import/convert-figma-link',
  readsWholeDocument: true,
  run: ({ file, pictures, nodeId }, { emit }) =>
    convertParsedFig(async () => {
      const parsed = readJson(await file.text());
      const images = new Map<string, Uint8Array>();
      for (const [ref, picture] of pictures)
        images.set(ref, new Uint8Array(await picture.arrayBuffer()));
      return figmaFileToParsedFig({ file: parsed, images, nodeId });
    }, emit),
});

function readJson(text: string): ApiFile {
  let answer: { document?: ApiNode } | null;
  try {
    answer = JSON.parse(text) as { document?: ApiNode } | null;
  } catch (cause) {
    throw new FigImportError('figma-unreadable', 'Not JSON', { cause });
  }
  if (!Array.isArray(answer?.document?.children))
    throw new FigImportError('figma-unreadable', 'No document in the answer');
  return answer as ApiFile;
}
