import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock the I/O boundaries so the flow runs headless (node env, no DOM): the
// download helper and the toast. We assert the flow CALLED them with the right
// payload/filename — the never-silent + correct-bytes contract — not the DOM.
vi.mock('@/shared/utils/downloadBlob', () => ({ downloadBlob: vi.fn() }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));

import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setActiveExportChannel } from '@/features/editor/core/engine/activeExportChannel';
import { runExport } from '@/features/editor/core/operations/runExport';
import { downloadBlob } from '@/shared/utils/downloadBlob';
import { notify } from '@repo/ui-kit/feedback/notify';

const cleanups: Array<() => void> = [];

async function setup() {
  const doc = await WorkspaceTesting.open({ workspaceId: `ws-${Math.random().toString(36).slice(2)}` });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const detach = attachSceneGraph(page.sceneGraph);
  await doc.atomic('seed', () =>
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 40 } }),
      id: 'rect',
      name: 'Hero',
    }),
  );
  cleanups.push(() => {
    detach();
    setActiveExportChannel(null);
    setCurrentDoc(null);
    void doc.destroy();
  });
  return { graph: page.sceneGraph };
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

describe('runExport', () => {
  it('SVG → serializes and downloads an .svg (never rasterized)', async () => {
    await setup();
    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    expect(result.data?.svg).toContain('<svg');
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    const [data, filename, mime] = (downloadBlob as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(String(data)).toContain('<svg');
    expect(filename).toBe('Hero.svg');
    expect(mime).toBe('image/svg+xml');
  });

  it('SVG filename folds suffix + @Nx scale (design-tool convention)', async () => {
    await setup();
    await runExport({
      nodeId: 'rect',
      setting: { format: 'svg', scale: 2, suffix: '-dark', contentsOnly: true },
    });
    const [, filename] = (downloadBlob as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(filename).toBe('Hero-dark@2x.svg');
  });

  it('PNG → uses the active export channel bytes and downloads an .png', async () => {
    await setup();
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const exportNode = vi.fn(() => bytes);
    setActiveExportChannel({ exportNode });

    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'png', scale: 2, suffix: '', contentsOnly: true },
    });

    expect(exportNode).toHaveBeenCalledWith('rect', { scale: 2, format: 'png' });
    expect(result.ok).toBe(true);
    expect(result.data?.bytes).toBe(bytes);
    const [data, filename, mime] = (downloadBlob as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(data).toBe(bytes);
    expect(filename).toBe('Hero@2x.png');
    expect(mime).toBe('image/png');
  });

  it('PNG with NO channel → never-silent notify, no download, ok:false', async () => {
    await setup();
    setActiveExportChannel(null);
    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'png', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(false);
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('PDF → notifies "coming soon", no download, ok:false (never a broken file)', async () => {
    await setup();
    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'pdf', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(false);
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('PDF export coming soon');
  });
});
