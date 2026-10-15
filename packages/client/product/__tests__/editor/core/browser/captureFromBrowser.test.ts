import { describe, expect, it, vi } from 'vitest';
import {
  captureFromBrowser,
  INSERT_PAGE_VIEWPORT,
} from '@/features/editor/core/browser/captureFromBrowser';
import type {
  BrowserCaptureRequest,
  BrowserCaptureResult,
  BrowserState,
} from '@/platform/BrowserHost';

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
const SOURCE_FAMILY = 'Custom Source Sans';
/** One text layer set in a font the capture embedded. */
const TREE_WITH_FONT = {
  root: {
    ...TREE.root,
    children: [
      {
        kind: 'text',
        name: 'Heading',
        rect: { x: 0, y: 0, width: 100, height: 20 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        text: {
          characters: 'Heading',
          fontFamily: SOURCE_FAMILY,
          fontSize: 16,
          color: { r: 0, g: 0, b: 0, a: 1 },
        },
      },
    ],
  },
  assets: [],
  fonts: [
    {
      family: SOURCE_FAMILY,
      weight: 400,
      italic: false,
      dataUrl: 'data:font/ttf;base64,AAEAAAcJ',
    },
  ],
};
const PANE = { width: 812, height: 640, pixelRatio: 2 };

type State = Pick<BrowserState, 'url' | 'title' | 'selection'>;
const state = (over: Partial<State> = {}): State => ({
  url: 'https://ex.com/p',
  title: 'Example',
  selection: {
    name: 'Get started',
    tag: 'button',
    path: 'main > button',
    rect: { x: 0, y: 0, width: 1, height: 1 },
  },
  ...over,
});
const host = (result: BrowserCaptureResult) => ({
  capturePage: vi.fn(
    async (_request: BrowserCaptureRequest): Promise<BrowserCaptureResult> =>
      result,
  ),
});
const captured = (layerTree: unknown = TREE): BrowserCaptureResult => ({
  ok: true,
  layerTree,
  warnings: [],
});

describe('captureFromBrowser', () => {
  it('loads the whole page at the insert viewport and the pane density', async () => {
    const h = host(captured());
    const out = await captureFromBrowser(h, state(), 'page', PANE);
    expect(h.capturePage).toHaveBeenCalledWith({
      url: 'https://ex.com/p',
      viewport: { width: 1440, height: 900, pixelRatio: 2 },
      rootPath: undefined,
    });
    expect(INSERT_PAGE_VIEWPORT).toEqual({ width: 1440, height: 900 });
    expect(out).toMatchObject({ ok: true, name: 'Example' });
  });

  it('loads a selection at the pane size and roots it at the picked path', async () => {
    const h = host(captured());
    const out = await captureFromBrowser(h, state(), 'selection', PANE);
    expect(h.capturePage).toHaveBeenCalledWith({
      url: 'https://ex.com/p',
      viewport: PANE,
      rootPath: 'main > button',
    });
    expect(out).toMatchObject({ ok: true, name: 'Get started' });
    if (out.ok)
      expect(
        out.ir.pages[0]!.nodes.find((n) => n.parentId === null)!.name,
      ).toBe('Get started');
  });

  it('names an untitled page capture after the host', async () => {
    const out = await captureFromBrowser(
      host(captured()),
      state({ title: '' }),
      'page',
      PANE,
    );
    expect(out).toMatchObject({ ok: true, name: 'ex.com' });
  });

  it('carries the fonts the capture embedded into the IR', async () => {
    const out = await captureFromBrowser(
      host(captured(TREE_WITH_FONT)),
      state(),
      'page',
      PANE,
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.ir.fonts).toHaveLength(1);
    expect(out.ir.fonts![0]!.family).toContain(SOURCE_FAMILY);
  });

  it('rejects a malformed tree without producing an IR', async () => {
    const out = await captureFromBrowser(
      host(captured({ root: 7 })),
      state(),
      'page',
      PANE,
    );
    expect(out).toEqual({
      ok: false,
      message: 'This page could not be captured.',
      clearSelection: false,
    });
  });

  it('keeps the selection when the element is not on a fresh load', async () => {
    const out = await captureFromBrowser(
      host({
        ok: false,
        error: 'root-not-found',
        message: "This element isn't on a fresh load of the page.",
      }),
      state(),
      'selection',
      PANE,
    );
    expect(out).toEqual({
      ok: false,
      message: "This element isn't on a fresh load of the page.",
      clearSelection: false,
    });
  });

  it.each([
    ['busy', 'Another capture is still running.'],
    ['limit', 'capture exceeded 20000 layer nodes'],
    ['capture-timeout', 'The page took too long to capture.'],
  ] as const)(
    'passes a %s failure through and keeps the selection',
    async (error, message) => {
      const out = await captureFromBrowser(
        host({ ok: false, error, message }),
        state(),
        'selection',
        PANE,
      );
      expect(out).toEqual({ ok: false, message, clearSelection: false });
    },
  );

  it('asks for a page first', async () => {
    const h = host(captured());
    const out = await captureFromBrowser(h, state({ url: null }), 'page', PANE);
    expect(out).toEqual({
      ok: false,
      message: 'Open a page first.',
      clearSelection: false,
    });
    expect(h.capturePage).not.toHaveBeenCalled();
  });

  it('asks for a picked element before capturing a selection', async () => {
    const h = host(captured());
    const out = await captureFromBrowser(
      h,
      state({ selection: null }),
      'selection',
      PANE,
    );
    expect(out).toMatchObject({ ok: false, clearSelection: false });
    expect(h.capturePage).not.toHaveBeenCalled();
  });

  it('reports an unsupported host', async () => {
    const out = await captureFromBrowser({}, state(), 'page', PANE);
    expect(out).toEqual({
      ok: false,
      message: 'Capturing is not available in this browser.',
      clearSelection: false,
    });
  });
});
