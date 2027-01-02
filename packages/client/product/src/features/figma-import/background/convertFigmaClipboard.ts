/**
 * The background work of a paste from Figma: first what the copy is led by, so the frame holding
 * its place soon has the right size, then its conversion with the pictures fetched meanwhile.
 *
 * The worker imports this module: it must not import the runner.
 */
import { base64ToBytes, createCacheScope } from '@repo/shared';
import { defineBackgroundTask } from '@/shared/background/backgroundTask';
import type { SourceIRNodesPart } from '@/shared/background/sourceIRParts';
import type { DesignLead } from '@/features/import-jobs/core/pastedDesign';
import { buildTree } from '../buildTree';
import { parseFigFile, type ParsedFigFile } from '../parseFigFile';
import {
  convertParsedFig,
  isShownCanvas,
  type ConvertFigFileResult,
} from './convertFigFile';

/**
 * The copy last read for its lead, so its conversion does not read it again. One at a time, for
 * that very copy; the conversion takes it, and what none takes goes with the worker.
 */
const readAhead = createCacheScope().slot<{
  readonly archive: string;
  readonly parsed: Promise<ParsedFigFile>;
} | null>(null);

/** The first copied layer, or null when the copy does not read: converting it says why. */
export const figmaClipboardLeadTask = defineBackgroundTask<
  string,
  DesignLead | null
>({
  name: 'figma-import/figma-clipboard-lead',
  async run(archive) {
    try {
      if (readAhead.current?.archive !== archive)
        readAhead.current = { archive, parsed: readCopy(archive) };
      const { nodeChanges } = await readAhead.current.parsed;
      const lead =
        buildTree(nodeChanges).children.find(isShownCanvas)?.children[0]?.node;
      const { x: width = 0, y: height = 0 } = lead?.size ?? {};
      return {
        output:
          lead?.name && width > 0 && height > 0
            ? { name: lead.name, size: { width, height } }
            : null,
      };
    } catch {
      return { output: null };
    }
  },
});

export const convertFigmaClipboardTask = defineBackgroundTask<
  { readonly archive: string; readonly pictures: ReadonlyMap<string, Blob> },
  ConvertFigFileResult,
  SourceIRNodesPart
>({
  name: 'figma-import/convert-figma-clipboard',
  readsWholeDocument: true,
  run: ({ archive, pictures }, { emit }) =>
    convertParsedFig(
      async () => {
        const ahead = readAhead.current;
        readAhead.current = null;
        const parsed = await (ahead?.archive === archive
          ? ahead.parsed
          : readCopy(archive));
        const images = new Map<string, Uint8Array>();
        for (const [hash, picture] of pictures)
          images.set(hash, new Uint8Array(await picture.arrayBuffer()));
        return { ...parsed, zipImages: images };
      },
      emit,
      // The components it uses come along on a canvas of their own; their layers are in it already.
      isShownCanvas,
    ),
});

const readCopy = (base64: string) =>
  parseFigFile(base64ToBytes(base64).buffer as ArrayBuffer);
