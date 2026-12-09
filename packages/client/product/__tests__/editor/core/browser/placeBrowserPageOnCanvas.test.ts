import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { placeBrowserPageOnCanvas } from '@/features/editor/core/browser/placeBrowserPageOnCanvas';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of docs.splice(0)) await doc.destroy();
});

describe('placeBrowserPageOnCanvas', () => {
  it('refuses a page that is not one of the user pages before capturing anything', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    docs.push(doc);
    const libraryId = await doc.atomic('library', () =>
      doc.ensureLibraryPage(),
    );
    const capturePage = vi.fn();
    const place = (pageId: string) =>
      placeBrowserPageOnCanvas(
        () => ({ doc, activePageId: () => null }),
        {
          state: { url: 'https://example.com/', title: '', selection: null },
          capturer: { capturePage },
        },
        { target: 'page', pane: { width: 1440, height: 900, pixelRatio: 1 } },
        { pageId },
      );

    for (const pageId of ['missing', libraryId])
      await expect(place(pageId)).rejects.toThrow(/^missing-page: page /);
    expect(capturePage).not.toHaveBeenCalled();
  });
});
