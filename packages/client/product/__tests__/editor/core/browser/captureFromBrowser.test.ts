import { describe, expect, it, vi } from 'vitest';
import { captureFromBrowser } from '@/features/editor/core/browser/captureFromBrowser';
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
  it('loads the full insert viewport and keeps the page title, library names and embedded fonts', async () => {
    const layerTree = {
      ...TREE_WITH_FONT,
      root: {
        ...TREE.root,
        children: [
          ...TREE_WITH_FONT.root.children,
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
    const h = host(captured(layerTree));
    const out = await captureFromBrowser(h, state(), 'page', {
      ...PANE,
      pixelRatio: 1.5,
    });
    expect(h.capturePage).toHaveBeenCalledExactlyOnceWith({
      url: 'https://ex.com/p',
      viewport: { width: 1440, height: 900, pixelRatio: 2 },
    });
    if (!out.ok) throw new Error(out.message);
    expect(out.name).toBe('Example');
    const page = out.ir.pages[0]!;
    expect(
      page.nodes.find((node) => page.rootIds.includes(node.id))?.name,
    ).toBe(state().title);
    expect(page.nodes.find((node) => node.components.componentSet)?.name).toBe(
      'Pinned story scenes',
    );
    expect(out.ir.fonts).toHaveLength(1);
    expect(out.ir.fonts![0]!.family).toContain(SOURCE_FAMILY);
  });
  it('loads the picked path at the pane size and keeps it as a rounded, named root', async () => {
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
    const h = host(captured(pill));
    const out = await captureFromBrowser(h, state(), 'selection', {
      ...PANE,
      pixelRatio: 1.5,
    });
    expect(h.capturePage).toHaveBeenCalledExactlyOnceWith({
      url: 'https://ex.com/p',
      viewport: PANE,
      rootPath: 'main > button',
      rootTag: 'button',
    });
    if (!out.ok) throw new Error(out.message);
    expect(out.name).toBe('Get started');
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

  it('passes host failures through for a picked element', async () => {
    const h = host(captured());
    for (const [error, message] of [
      ['root-not-found', "This element isn't on a fresh load of the page."],
      ['busy', 'Another capture is still running.'],
      ['limit', 'capture exceeded 20000 layer nodes'],
      ['capture-timeout', 'The page took too long to capture.'],
    ] as const) {
      h.capturePage.mockResolvedValueOnce({ ok: false, error, message });
      await expect(
        captureFromBrowser(h, state(), 'selection', PANE),
      ).resolves.toEqual({
        ok: false,
        message,
      });
    }
  });

  it('asks for a page or a picked element before calling the host', async () => {
    const h = host(captured());
    await expect(
      captureFromBrowser(h, state({ url: null }), 'page', PANE),
    ).resolves.toEqual({ ok: false, message: 'Open a page first.' });
    await expect(
      captureFromBrowser(h, state({ selection: null }), 'selection', PANE),
    ).resolves.toEqual({ ok: false, message: 'Select an element first.' });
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
