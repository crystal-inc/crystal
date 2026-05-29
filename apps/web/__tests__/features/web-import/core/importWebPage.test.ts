import { describe, expect, it } from 'vitest';
import { importWebPage } from '@/features/web-import/core/importWebPage';
import { sampleTree } from '../convert/fixtures/sampleTree';

describe('importWebPage', () => {
  it('renders (injected fake), converts, and inserts into a fresh workspace', async () => {
    const { workspaceId, doc } = await importWebPage('https://example.com', {
      render: async () => sampleTree,
    });

    expect(typeof workspaceId).toBe('string');
    expect(workspaceId.length).toBeGreaterThan(0);

    const page = doc.getPages()[0]!;
    expect(page.sceneGraph.getRootIds().length).toBeGreaterThan(0);
    // The converted tree has more than one node (frame + text + image).
    expect(page.sceneGraph.getAllNodes().size).toBeGreaterThan(1);
  });

  it('passes the requested url through to the render dependency', async () => {
    let seenUrl: string | undefined;
    await importWebPage('https://example.com/page', {
      render: async (url) => {
        seenUrl = url;
        return sampleTree;
      },
    });

    expect(seenUrl).toBe('https://example.com/page');
  });
});
