// The page the apps' page preview worker tests load (native:
// `pagePreviewWorker.webkit.test.ts`, web: `pagePreviewWorker.chromium.test.ts`),
// built or served by each app's own Vite config: it starts that app's real page
// preview worker and has it render a two-page document.
import { createNode } from '@repo/engine/nodes';
import { solidFill } from '@repo/paint';
import { WorkspaceDoc } from '@repo/workspace';
import { loadPagePreviewWasm } from '@/features/editor/core/page-previews/pagePreviewWasm';
import { startPagePreviewWorker } from '@/features/editor/core/page-previews/startPagePreviewWorker';
import type { PagePreviewWorkerReply } from '@/features/editor/core/page-previews/worker/pagePreviewProtocol';

interface BakedSummary {
  pageId: string;
  incomplete: boolean;
  width: number;
  height: number;
  distinctColors: number;
}

async function fixtureDocument(): Promise<WorkspaceDoc> {
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: 'webkit-pages',
  });
  const first = doc.getPages()[0]!;
  const second = doc.getPage(doc.addPage('Second'))!;
  await doc.atomic('Fixture', () => {
    first.sceneGraph.addNode(
      createNode('rect', {
        transform: { x: 0, y: 0, width: 300, height: 200, rotation: 0 },
        fills: { fills: [solidFill({ r: 0.9, g: 0.1, b: 0.1, a: 1 })] },
      }),
    );
    second.sceneGraph.addNode(
      createNode('ellipse', {
        transform: { x: 40, y: 40, width: 200, height: 200, rotation: 0 },
        fills: { fills: [solidFill({ r: 0.1, g: 0.2, b: 0.9, a: 1 })] },
      }),
    );
  });
  return doc;
}

async function summarize(
  reply: Extract<PagePreviewWorkerReply, { type: 'baked' }>,
): Promise<BakedSummary> {
  const bitmap = await createImageBitmap(
    new Blob([reply.jpeg as BlobPart], { type: 'image/jpeg' }),
  );
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d')!;
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
  const colors = new Set<number>();
  for (let at = 0; at < data.length && colors.size < 64; at += 4 * 97)
    colors.add(
      (data[at]! >> 4) * 256 + (data[at + 1]! >> 4) * 16 + (data[at + 2]! >> 4),
    );
  return {
    pageId: reply.pageId,
    incomplete: reply.incomplete,
    width: bitmap.width,
    height: bitmap.height,
    distinctColors: colors.size,
  };
}

Object.assign(globalThis, {
  async __bakePagePreviews() {
    const doc = await fixtureDocument();
    const pageIds = doc.getPages().map((page) => page.id);
    const worker = startPagePreviewWorker();
    const replies: PagePreviewWorkerReply[] = [];
    let onStarted = (_available: boolean) => {};
    const started = new Promise<boolean>((resolve) => (onStarted = resolve));
    const done = new Promise<void>((resolve, reject) => {
      worker.onerror = (event) =>
        reject(new Error(event.message || 'worker error'));
      worker.onmessage = ({ data }) => {
        replies.push(data);
        if (data.type === 'ready') {
          onStarted(data.webgl2);
          if (!data.webgl2) resolve();
        }
        const answered = replies.filter(
          (reply) => reply.type === 'baked' || reply.type === 'failed',
        );
        if (answered.length === pageIds.length) resolve();
      };
    });
    if (await started) {
      const wasm = await loadPagePreviewWasm();
      worker.postMessage(
        {
          type: 'init',
          wasm,
          bundledFonts: [],
          snapshot: doc.captureSnapshot(),
        },
        { transfer: [wasm] },
      );
      worker.postMessage({ type: 'bake', pageIds, known: {} });
    }
    const timedOut = await Promise.race([
      done.then(() => false),
      new Promise<boolean>((resolve) =>
        setTimeout(() => resolve(true), 60_000),
      ),
    ]);
    worker.postMessage({ type: 'dispose' });
    worker.terminate();
    await doc.destroy();
    const baked = await Promise.all(
      replies
        .filter((reply) => reply.type === 'baked')
        .map((reply) => summarize(reply)),
    );
    return {
      timedOut,
      replies: replies.map((reply) => reply.type),
      pageIds,
      ready: replies.find((reply) => reply.type === 'ready') ?? null,
      failed: replies.filter((reply) => reply.type === 'failed'),
      baked,
    };
  },
});
