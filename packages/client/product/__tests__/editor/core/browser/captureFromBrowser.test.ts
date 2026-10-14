import { describe, expect, it, vi } from 'vitest';
import { captureFromBrowser } from '@/features/editor/core/browser/captureFromBrowser';

const TREE = {
  root: {
    kind: 'frame',
    name: 'Web page',
    rect: { x: 0, y: 0, width: 120, height: 40 },
    opacity: 1,
    fills: [],
    cornerRadius: 0,
    children: [],
  },
  assets: [],
};
const snapshot = (over = {}) => ({
  url: 'https://ex.com/p',
  title: 'Example',
  documentId: 3,
  selection: {
    name: 'Get started',
    tag: 'button',
    path: 'button',
    rect: { x: 0, y: 0, width: 1, height: 1 },
  },
  ...over,
});
const session = (result: unknown, snap = snapshot()) =>
  ({
    getSnapshot: () => snap,
    capture: vi.fn().mockResolvedValue(result),
  }) as never;

describe('captureFromBrowser', () => {
  it('captures the current document and names the root after the selection', async () => {
    const s = session({
      ok: true,
      layerTree: TREE,
      warnings: [],
      unresolvedAssets: 1,
    });
    const out = await captureFromBrowser(s, 'selection');
    expect(
      (s as { capture: ReturnType<typeof vi.fn> }).capture,
    ).toHaveBeenCalledWith('selection', 3);
    expect(out).toMatchObject({
      ok: true,
      name: 'Get started',
      unresolvedAssets: 1,
    });
    if (out.ok)
      expect(
        out.ir.pages[0]!.nodes.find((n) => n.parentId === null)!.name,
      ).toBe('Get started');
  });

  it('names a page capture after the title', async () => {
    const out = await captureFromBrowser(
      session({ ok: true, layerTree: TREE, warnings: [], unresolvedAssets: 0 }),
      'page',
    );
    expect(out).toMatchObject({ ok: true, name: 'Example' });
  });

  it('names an untitled page capture after the host', async () => {
    const out = await captureFromBrowser(
      session(
        { ok: true, layerTree: TREE, warnings: [], unresolvedAssets: 0 },
        snapshot({ title: '' }),
      ),
      'page',
    );
    expect(out).toMatchObject({ ok: true, name: 'ex.com' });
  });

  it('rejects a malformed tree without producing an IR', async () => {
    const out = await captureFromBrowser(
      session({
        ok: true,
        layerTree: { root: 7 },
        warnings: [],
        unresolvedAssets: 0,
      }),
      'page',
    );
    expect(out).toEqual({
      ok: false,
      message: 'This page could not be captured.',
      clearSelection: false,
    });
  });

  it('passes host errors through and asks to clear a detached selection', async () => {
    const out = await captureFromBrowser(
      session({
        ok: false,
        error: 'element-detached',
        message: 'The selected element is no longer on the page.',
      }),
      'selection',
    );
    expect(out).toEqual({
      ok: false,
      message: 'The selected element is no longer on the page.',
      clearSelection: true,
    });
  });

  it.each([
    ['stale-document', 'The page changed before it could be captured.'],
    ['limit', 'capture exceeded 20000 layer nodes'],
  ])('passes a %s failure through and keeps the selection', async (error, message) => {
    const out = await captureFromBrowser(
      session({ ok: false, error, message }),
      'selection',
    );
    expect(out).toEqual({ ok: false, message, clearSelection: false });
  });

  it('reports an unsupported host', async () => {
    const out = await captureFromBrowser(
      { getSnapshot: () => snapshot() } as never,
      'page',
    );
    expect(out).toMatchObject({
      ok: false,
      message: 'Capturing is not available in this browser.',
    });
  });
});
