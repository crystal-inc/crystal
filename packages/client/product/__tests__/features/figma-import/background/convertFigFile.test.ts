import { afterEach, describe, expect, it } from 'vitest';
import type { SourceImportIR } from '@repo/engine/import';
import { textFragmentToPmJson } from '@repo/engine/nodes';
import { setIdGenerator } from '@repo/shared';
import { buildTree } from '@/features/figma-import/buildTree';
import { buildComponentLibrary } from '@/features/figma-import/convertNode';
import { convertFigmaTreeToSourceIR } from '@/features/figma-import/convertToSourceIR';
import { convertFigFileInBackground } from '@/features/figma-import/background/convertFigFileInBackground';
import { FigImportError } from '@/features/figma-import/FigImportError';
import { parseFigFile } from '@/features/figma-import/parseFigFile';
import { BACKGROUND_TASKS } from '@/shared/background/backgroundTaskRegistry';
import { createBackgroundTaskRunner } from '@/shared/background/runBackgroundTask';
import { startFakeBackgroundWorker } from '../../../shared/background/_fakeBackgroundWorker';
import { currentLayoutFigFile } from '../_currentLayoutFigFile';

const counter = () => {
  let next = 0;
  setIdGenerator(() => `id-${++next}`);
};

afterEach(() => counter());

const SLICES = { budgetMs: 8, yield: () => Promise.resolve() };

/** The IR with every text body as ProseMirror JSON, for comparing. */
const comparable = (ir: SourceImportIR) => ({
  ...ir,
  pages: ir.pages.map((page) => ({
    ...page,
    nodes: page.nodes.map((node) =>
      node.components.text
        ? {
            ...node,
            components: {
              ...node.components,
              text: {
                ...node.components.text,
                doc: textFragmentToPmJson(node.components.text.doc),
              },
            },
          }
        : node,
    ),
  })),
});

const fakeWorkerRunner = () =>
  createBackgroundTaskRunner({
    start: () => startFakeBackgroundWorker(BACKGROUND_TASKS),
  });

describe('converting a .fig file in the background', () => {
  it('lands the same IR as converting it on this thread, across a worker boundary', async () => {
    counter();
    const parsed = await parseFigFile(currentLayoutFigFile());
    const canvases = buildTree(parsed.nodeChanges).children.filter(
      (c) => c.type === 'CANVAS',
    );
    const expected = comparable(
      convertFigmaTreeToSourceIR(
        canvases,
        parsed.blobs,
        parsed.zipImages,
        buildComponentLibrary(canvases),
      ),
    );
    expect(expected.pages[0]!.nodes.length).toBeGreaterThan(0);

    counter();
    const runner = fakeWorkerRunner();
    const ir = await convertFigFileInBackground(currentLayoutFigFile(), {
      slices: SLICES,
      runner,
    });
    runner.dispose();
    expect(comparable(ir)).toEqual(expected);
  });

  it("rebuilds the conversion's own error, code and user copy included", async () => {
    const runner = fakeWorkerRunner();
    const garbage = new File([new Uint8Array(64).fill(7)], 'garbage.fig');
    const failure = convertFigFileInBackground(garbage, {
      slices: SLICES,
      runner,
    });
    await expect(failure).rejects.toBeInstanceOf(FigImportError);
    await expect(failure).rejects.toMatchObject({
      code: 'invalid-format',
      userMessage: 'This .fig file uses an unsupported format.',
    });
    runner.dispose();
  });
});
