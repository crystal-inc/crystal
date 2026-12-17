import { describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import {
  pagePreviewBackground,
  parsePageCanvasBackground,
  parsePageCanvasColor,
} from '../../src/design-document/pageCanvasBackground';

describe.each(['yjs', 'compact'] as const)(
  'a dark canvas colour (%s)',
  (backend) => {
    it('is independent of light colour and pattern writes, including clears', async () => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `dark-bg-${backend}`,
        backend,
      });
      const page = doc.getPages()[0]!;
      expect(page.darkCanvasColor).toBeNull();
      const changed = vi.fn();
      const stop = doc.subscribePages(changed);

      await doc.atomic('Dark colour', () =>
        doc.setPageDarkCanvasColor(page.id, '#123456'),
      );
      expect(changed).toHaveBeenCalled();
      expect(page.darkCanvasColor).toBe('#123456');
      expect(page.canvasBackground).toBeNull();
      expect(pagePreviewBackground(page)).toBe('#fafafa');

      const background = { color: '#ffccee', pattern: 'dots' } as const;
      await doc.atomic('Background', () =>
        doc.setPageCanvasBackground(page.id, background),
      );
      expect(page.darkCanvasColor).toBe('#123456');
      expect(pagePreviewBackground(page)).toBe('#ffccee');
      await doc.atomic('Clear dark colour', () =>
        doc.setPageDarkCanvasColor(page.id, null),
      );
      expect(page.darkCanvasColor).toBeNull();
      expect(page.canvasBackground).toEqual(background);
      doc.undo.undo();
      expect(page.darkCanvasColor).toBe('#123456');
      await doc.atomic('Clear background', () =>
        doc.setPageCanvasBackground(page.id, null),
      );
      expect(page.darkCanvasColor).toBe('#123456');
      stop();
      await doc.destroy();
    });

    it('travels with a duplicate and persists independently on each page', async () => {
      const options = {
        workspaceId: `dark-bg-${crypto.randomUUID()}`,
        backend,
      };
      const doc = await WorkspaceDoc.open(options);
      const page = doc.getPages()[0]!;
      const background = { color: '#123456', pattern: 'dots' } as const;
      await doc.atomic('Canvas background', () => {
        doc.setPageCanvasBackground(page.id, background);
        doc.setPageDarkCanvasColor(page.id, '#010203');
      });
      const copy = await doc.atomic('Duplicate page', () =>
        doc.duplicatePage(page.id),
      );
      await doc.atomic('Clear original', () =>
        doc.setPageDarkCanvasColor(page.id, null),
      );
      // Wait for the pool to release the instance so reopening reads IndexedDB.
      const closed = new Promise<void>((resolve) =>
        doc.subscribeDestroyed(resolve),
      );
      await doc.destroy();
      await closed;

      const reopened = await WorkspaceDoc.open(options);
      try {
        expect(reopened.getPage(page.id)!.darkCanvasColor).toBeNull();
        expect(reopened.getPage(copy)!.canvasBackground).toEqual(background);
        expect(reopened.getPage(copy)!.darkCanvasColor).toBe('#010203');
      } finally {
        await reopened.destroy();
      }
    });
  },
);

describe('a page canvas background', () => {
  it('is absent until set, then read back from the document', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w-page-bg-set' });
    const page = doc.getPages()[0]!;
    expect(page.canvasBackground).toBe(null);

    await doc.atomic('Canvas background', () =>
      doc.setPageCanvasBackground(page.id, {
        color: '#ff0000',
        pattern: 'dots',
      }),
    );
    expect(doc.getPage(page.id)!.canvasBackground).toEqual({
      color: '#ff0000',
      pattern: 'dots',
    });

    await doc.atomic('Canvas background', () =>
      doc.setPageCanvasBackground(page.id, null),
    );
    expect(doc.getPage(page.id)!.canvasBackground).toBe(null);
    await doc.destroy();
  });

  it('is one undo step and announces itself to page subscribers', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w-page-bg-undo' });
    const page = doc.getPages()[0]!;
    const changed = vi.fn();
    const stop = doc.subscribePages(changed);

    await doc.atomic('Canvas background', () =>
      doc.setPageCanvasBackground(page.id, {
        color: '#00ff00',
        pattern: 'plain',
      }),
    );
    expect(changed).toHaveBeenCalled();
    expect(doc.undo.peekUndoLabel()).toBe('Canvas background');
    doc.undo.undo();
    expect(doc.getPage(page.id)!.canvasBackground).toBe(null);

    stop();
    await doc.destroy();
  });

  it('refuses a stored value that is not a whole background', () => {
    expect(parsePageCanvasBackground({ color: '#fff' })).toBe(null);
    expect(parsePageCanvasBackground({ color: '', pattern: 'dots' })).toBe(
      null,
    );
    expect(parsePageCanvasBackground({ color: '#fff', pattern: 'grid' })).toBe(
      null,
    );
    expect(parsePageCanvasBackground('red')).toBe(null);
  });

  it('applies the same colour limits to both themes', () => {
    for (const color of [42, '', 'x'.repeat(65)]) {
      expect(parsePageCanvasColor(color)).toBeNull();
      expect(parsePageCanvasBackground({ color, pattern: 'dots' })).toBeNull();
    }
  });
});
