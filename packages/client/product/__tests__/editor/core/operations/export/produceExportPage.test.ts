import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { installClientHost, type ClientHost } from '@/platform';
import { produceExport } from '@/features/editor/core/operations/runExport';
import type { RenderDetachedOffThread } from '@/features/detached-render/detachedRenderJob';

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function documentWithCard(): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  cleanups.push(() => doc.destroy());
  const card = {
    ...createNode('rect', { transform: { x: 0, y: 0, width: 40, height: 20 } }),
    id: 'card',
    name: 'Card',
  };
  doc.getPages()[0]!.sceneGraph.addNode(card, null);
  return doc;
}

/** The host boundary: a worker that renders export jobs, and no detached renderer of its own. */
function installWorker(renderDetached: RenderDetachedOffThread) {
  cleanups.push(
    installClientHost({
      detachedRenderer: {
        createSession(): never {
          throw new Error('the editor thread renders nothing here');
        },
      },
      renderDetached,
    } as Partial<ClientHost> as ClientHost),
  );
}

describe('produceExport from a page', () => {
  it('draws a raster or PDF export of a page node in a detached render, from that node’s design', async () => {
    const doc = await documentWithCard();
    const bytes = new Uint8Array([7, 7, 7]);
    const renderDetached = vi.fn<RenderDetachedOffThread>(async (job) =>
      job.op === 'export'
        ? {
            op: 'export',
            ok: true,
            format: job.format,
            bytes,
            report: { outcomes: [] },
          }
        : {
            op: 'render',
            ok: false,
            reason: 'render-failed',
            detail: 'not a look',
          },
    );
    installWorker(renderDetached);

    const result = await produceExport(
      { nodeId: 'card', setting: { format: 'jpg', scale: 2, suffix: '' } },
      undefined,
      { page: { doc, graph: doc.getPages()[0]!.sceneGraph } },
    );

    expect(result).toMatchObject({
      ok: true,
      data: { filename: 'Card@2x.jpg', mimeType: 'image/jpeg', bytes },
    });
    const job = renderDetached.mock.calls[0]![0];
    expect(job).toMatchObject({
      op: 'export',
      documentId: doc.id,
      rootId: 'card',
      format: 'jpg',
      scale: 2,
      contentsOnly: true,
    });
    expect(job.op === 'export' && job.crystal).toContain('id="card"');
  });

  it('serializes an SVG from the page graph with no canvas and no render', async () => {
    const doc = await documentWithCard();
    const renderDetached = vi.fn<RenderDetachedOffThread>();
    installWorker(renderDetached);

    const result = await produceExport(
      { nodeId: 'card', setting: { format: 'svg', scale: 1, suffix: '' } },
      undefined,
      { page: { doc, graph: doc.getPages()[0]!.sceneGraph } },
    );

    expect(result.ok).toBe(true);
    expect(result.data?.svg).toContain('<svg');
    expect(renderDetached).not.toHaveBeenCalled();
  });
});
