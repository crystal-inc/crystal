import { describe, expect, it, vi } from 'vitest';
import { captureFromBrowser } from '@/features/editor/core/browser/captureFromBrowser';
import { INSERT_PAGE_VIEWPORT } from '@/shared/web-capture/pageCaptureViewport';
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
  it('renames the declared website root and keeps component library names', async () => {
    const layerTree = {
      ...TREE,
      root: {
        ...TREE.root,
        children: [
          {
            ...TREE.root,
            name: 'Pinned story',
            rect: { x: 0, y: 0, width: 120, height: 40 },
            interaction: {
              sourceKey: 1,
              scrollScene: {
                start: 0,
                activeEnd: 100,
                end: 200,
                top: 0,
                initialIndex: 0,
                states: [{ sourceKey: 2, from: 0 }],
                controls: [],
              },
            },
            children: [
              {
                ...TREE.root,
                name: 'First scene',
                interaction: { sourceKey: 2 },
              },
            ],
          },
        ],
      },
    };
    const out = await captureFromBrowser(
      host(captured(layerTree)),
      state(),
      'page',
      PANE,
    );
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error(out.message);
    const page = out.ir.pages[0]!;
    expect(
      page.nodes.find((node) => page.rootIds.includes(node.id))?.name,
    ).toBe(state().title);
    expect(page.nodes.find((node) => node.components.componentSet)?.name).toBe(
      'Pinned story scenes',
    );
  });
  it('loads the whole page at the insert viewport and the pane density', async () => {
    const h = host(captured());
    const out = await captureFromBrowser(h, state(), 'page', PANE);
    expect(h.capturePage).toHaveBeenCalledWith({
      url: 'https://ex.com/p',
      viewport: { width: 1440, height: 900, pixelRatio: 2 },
      rootPath: undefined,
      rootTag: undefined,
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
      rootTag: 'button',
    });
    expect(out).toMatchObject({ ok: true, name: 'Get started' });
    if (out.ok)
      expect(
        out.ir.pages[0]!.nodes.find((n) => n.parentId === null)!.name,
      ).toBe('Get started');
  });

  it('captures at the dashboard import density: a fractional display rounds up', async () => {
    const pane = { width: 812, height: 640, pixelRatio: 1.5 };
    const page = host(captured());
    await captureFromBrowser(page, state(), 'page', pane);
    expect(page.capturePage).toHaveBeenCalledWith(
      expect.objectContaining({
        viewport: { width: 1440, height: 900, pixelRatio: 2 },
      }),
    );
    const selection = host(captured());
    await captureFromBrowser(selection, state(), 'selection', pane);
    expect(selection.capturePage).toHaveBeenCalledWith(
      expect.objectContaining({
        viewport: { width: 812, height: 640, pixelRatio: 2 },
      }),
    );
  });

  it('keeps a picked element as its own rounded root under the element name', async () => {
    const pill = {
      root: {
        ...TREE.root,
        name: 'a',
        cornerRadius: [22, 22, 22, 22],
        fills: [{ type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } }],
        effects: [
          {
            type: 'drop-shadow',
            color: { r: 0, g: 0, b: 0, a: 0.25 },
            offset: { x: 0, y: 4 },
            blur: 12,
            spread: 0,
          },
        ],
        clipsContent: false,
      },
      assets: [],
    };
    const out = await captureFromBrowser(
      host(captured(pill)),
      state(),
      'selection',
      PANE,
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const roots = out.ir.pages[0]!.nodes.filter((n) => n.parentId === null);
    expect(roots).toHaveLength(1);
    expect(roots[0]!.name).toBe('Get started');
    expect(roots[0]!.components.cornerRadius).toEqual({
      cornerRadius: {
        kind: 'per-corner',
        values: { topLeft: 22, topRight: 22, bottomRight: 22, bottomLeft: 22 },
      },
    });
    expect(roots[0]!.components.effects?.effects).toHaveLength(1);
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
      expect(out).toEqual({ ok: false, message });
    },
  );

  it('asks for a page first', async () => {
    const h = host(captured());
    const out = await captureFromBrowser(h, state({ url: null }), 'page', PANE);
    expect(out).toEqual({
      ok: false,
      message: 'Open a page first.',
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
    expect(out).toMatchObject({ ok: false });
    expect(h.capturePage).not.toHaveBeenCalled();
  });

  it('reports an unsupported host', async () => {
    const out = await captureFromBrowser({}, state(), 'page', PANE);
    expect(out).toEqual({
      ok: false,
      message: 'Capturing is not available in this browser.',
    });
  });
});
