import { describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '../../src/testing';
import { parsePageCanvasBackground } from '../../src/design-document/pageCanvasBackground';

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

  it('travels with a duplicated page', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w-page-bg-dup' });
    const page = doc.getPages()[0]!;
    await doc.atomic('Canvas background', () =>
      doc.setPageCanvasBackground(page.id, {
        color: '#123456',
        pattern: 'dots',
      }),
    );
    const copy = await doc.atomic('Duplicate page', () =>
      doc.duplicatePage(page.id),
    );
    expect(doc.getPage(copy)!.canvasBackground).toEqual({
      color: '#123456',
      pattern: 'dots',
    });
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
});
