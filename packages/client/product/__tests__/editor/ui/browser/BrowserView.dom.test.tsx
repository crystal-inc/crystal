import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import type { SourceImportIR } from '@repo/engine/import';
import type { PickedElement } from '@repo/web-capture/bridge/protocol';
import type {
  BrowserHost,
  BrowserPickerAction,
  BrowserSession,
  BrowserState,
} from '@/platform/BrowserHost';
import { getClientHost } from '@/platform';
import type { BrowserContentRequest } from '@/features/editor/core/browser/browserContent';
import { useMountEffect } from '@repo/shared/react';
import { OverlayProvider } from '@repo/ui-kit/overlays';
import {
  EditorTabsProvider,
  useEditorTabsOwner,
} from '@/features/editor/core/hooks/useEditorTabs';
import {
  EditorSpaceProvider,
  useEditorSpace,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import type { EditorViewDescriptor } from '@/features/editor/core/editor-space/editorSpace';
import { BrowserView } from '@/features/editor/ui/editor/components/BrowserView';
import {
  browserCaptureRequest,
  captureFromBrowser,
} from '@/features/editor/core/browser/captureFromBrowser';
import { insertCapturedLayers } from '@/features/editor/core/operations/insertCapturedLayers';
import {
  beginClipboardCopy,
  copyCapturedLayers,
} from '@/features/editor/core/clipboard/importedClipboardSnapshot';
import { notify } from '@repo/ui-kit/feedback/notify';
import { renderWithDoc } from '../../../_test-utils';

vi.mock(
  '@/features/editor/core/browser/captureFromBrowser',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/editor/core/browser/captureFromBrowser')
    >()),
    captureFromBrowser: vi.fn(),
  }),
);
vi.mock('@/features/editor/core/operations/insertCapturedLayers', () => ({
  insertCapturedLayers: vi.fn(),
}));
vi.mock('@/features/editor/core/clipboard/importedClipboardSnapshot', () => ({
  beginClipboardCopy: vi.fn(),
  copyCapturedLayers: vi.fn(),
}));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));

const capture = vi.mocked(captureFromBrowser);
const insert = vi.mocked(insertCapturedLayers);
const begin = vi.mocked(beginClipboardCopy);
const copy = vi.mocked(copyCapturedLayers);
const toast = vi.mocked(notify);

const IR = {
  pages: [],
  assets: new Map(),
  warnings: [],
} as unknown as SourceImportIR;
const PICKED: PickedElement = {
  name: 'Get started',
  tag: 'button',
  path: 'main > button',
  rect: { x: 0, y: 0, width: 120, height: 40 },
};

/** The browser pane the native page fills, as the surface element measures it. */
const PANE = { width: 812, height: 640, pixelRatio: 2 };
const browserHost = {
  openExternal: vi.fn(async () => {}),
  create: vi.fn(),
  capturePage: vi.fn(),
} satisfies BrowserHost;
const pageCaptureArgs = (target: 'page' | 'selection') => [
  browserHost,
  expect.objectContaining({ url: 'https://ex.com' }),
  target,
  PANE,
];

beforeEach(() => {
  vi.clearAllMocks();
  begin.mockResolvedValue(undefined);
  insert.mockResolvedValue(['root']);
  Object.assign(getClientHost(), { browser: browserHost });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, PANE.width, PANE.height),
  );
  vi.stubGlobal('devicePixelRatio', PANE.pixelRatio);
});
afterEach(() => {
  cleanup();
  delete getClientHost().browser;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fakeSession(overrides: Partial<BrowserState>) {
  const state: BrowserState = {
    url: null,
    title: 'Example',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    error: null,
    errorUrl: null,
    notice: null,
    focused: false,
    profilePersistent: true,
    documentId: 3,
    picking: false,
    selection: null,
    ...overrides,
  };
  const actionListeners = new Set<(action: BrowserPickerAction) => void>();
  const session = {
    readiness: Promise.resolve(),
    getSnapshot: () => state,
    subscribe: () => () => {},
    navigate: vi.fn(async () => {}),
    back: vi.fn(async () => {}),
    forward: vi.fn(async () => {}),
    reload: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    focus: vi.fn(async () => {}),
    updateView: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    setPicking: vi.fn(async () => {}),
    clearSelection: vi.fn(async () => {}),
    setPickerBusy: vi.fn(async (_busy: boolean) => {}),
    onAction: (listener: (action: BrowserPickerAction) => void) => {
      actionListeners.add(listener);
      return () => {
        actionListeners.delete(listener);
      };
    },
  } satisfies BrowserSession;
  /** What the native host does when the in-page pill is pressed. */
  const press = (action: BrowserPickerAction) =>
    act(async () => {
      for (const listener of actionListeners) listener(action);
    });
  return { session, press, actionListeners };
}

/** The content request a tab owner hands the view, over one fake engine session. */
async function renderBrowser(
  overrides: Partial<BrowserState>,
  { managed = false } = {},
) {
  const { session, press, actionListeners } = fakeSession(overrides);
  const navigate = vi.fn(async (_target: unknown) => true);
  const runtime = { session, sessionId: 'session-1' };
  const descriptor: EditorViewDescriptor = {
    viewId: 'browser-1',
    paneId: managed ? 'space-1' : 'side',
    resource: { kind: 'browser', key: 'browser-1' },
  };
  const controller = new AbortController();
  const request = {
    adapter: {
      descriptor,
      signal: controller.signal,
      commands: {},
      release() {},
    },
    descriptor,
    signal: controller.signal,
    getRuntimeSnapshot: () => runtime,
    getSnapshot: session.getSnapshot,
    subscribe: () => () => {},
    start: () => {},
    navigate,
    retry: async () => {},
    subscribeFocusAddress: () => () => {},
  } as unknown as BrowserContentRequest;
  const mountCanvas = (
    doc: ReturnType<typeof useWorkspaceDoc>,
    editor: NonNullable<ReturnType<typeof useEditorSpace>>,
    viewId: string,
    paneId: string,
    pageId: string,
  ) => {
    const canvas = createPageCanvasSession(
      doc,
      doc.getPage(pageId)!,
      { viewId, paneId, resource: { kind: 'canvas', key: pageId } },
      () => true,
    );
    const unregister = editor.space.register(canvas.session.content);
    return { ...canvas, unregister };
  };
  const mounted: {
    editor?: NonNullable<ReturnType<typeof useEditorSpace>>;
    main?: CanvasSession;
  } = {};
  function Harness() {
    const current = useEditorSpace()!;
    const doc = useWorkspaceDoc();
    const tabs = useEditorTabsOwner();
    useMountEffect(() => {
      mounted.editor = current;
      const pageId = doc.getPages()[0]!.id;
      const main = mountCanvas(doc, current, 'main-canvas', 'main', pageId);
      mounted.main = main.session;
      if (managed) {
        tabs.controller.openSpace({
          kind: 'canvas',
          workspaceId: doc.id,
          pageId,
        });
        current.open({
          adapter: request.adapter,
          render: null,
          close: () => controller.abort(),
        });
      }
      return () => {
        main.unregister();
        main.close();
      };
    });
    return <BrowserView request={request} />;
  }
  const rendered = await renderWithDoc(
    <OverlayProvider>
      <EditorTabsProvider
        ownerId={crypto.randomUUID()}
        createBrowser={() => null}
        createCanvas={() => null}
      >
        <EditorSpaceProvider>
          <Harness />
        </EditorSpaceProvider>
      </EditorTabsProvider>
    </OverlayProvider>,
  );
  return {
    ...rendered,
    session,
    press,
    actionListeners,
    navigate,
    main: mounted.main!,
    openCanvas(viewId: string, paneId: string, pageId: string) {
      const current = mounted.editor!;
      const canvas = mountCanvas(rendered.doc, current, viewId, paneId, pageId);
      current.open({
        adapter: canvas.session.content,
        render: null,
        close: () => {
          canvas.unregister();
          canvas.close();
        },
      });
      return canvas.session;
    },
  };
}

it('shows the feature list before any page is open', async () => {
  await renderBrowser({ url: null });
  screen.getByRole('search');
  screen.getByText('Insert page');
  screen.getByText('Select element');
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Select element' })
      .disabled,
  ).toBe(true);
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Insert page' })
      .disabled,
  ).toBe(true);
});

it('goes where the start screen search says', async () => {
  const { user, navigate } = await renderBrowser({ url: null });
  const field = within(screen.getByRole('search')).getByRole('textbox', {
    name: 'Search or enter a URL',
  });
  await user.type(field, 'example.com{Enter}');
  await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
  expect(String(navigate.mock.calls[0]?.[0])).toContain('example.com');
});

it('lays out a browser opened in the background without an animation frame', async () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  const { session } = await renderBrowser({ url: 'https://ex.com' });

  await waitFor(() =>
    expect(session.updateView).toHaveBeenCalledWith(
      expect.objectContaining({ width: PANE.width, height: PANE.height }),
      true,
      [],
    ),
  );
  expect(frame).not.toHaveBeenCalled();
});

it('hides and restores the native guest when its surface is CSS-hidden', async () => {
  const { session, container } = await renderBrowser({ url: 'https://ex.com' });
  const surface = container.querySelector<HTMLElement>(
    '.editor-browser > .relative',
  );
  expect(surface).not.toBeNull();
  await waitFor(() =>
    expect(session.updateView).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: PANE.width }),
      true,
      [],
    ),
  );

  await act(async () => {
    surface!.style.visibility = 'hidden';
  });
  await waitFor(() =>
    expect(session.updateView).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: PANE.width }),
      false,
      [],
    ),
  );
  await act(async () => {
    surface!.style.visibility = '';
  });
  await waitFor(() =>
    expect(session.updateView).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: PANE.width }),
      true,
      [],
    ),
  );
});

it('passes the display scale to the native guest inside a scaled preview', async () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(
    PANE.width * 2,
  );
  const { session, container } = await renderBrowser({ url: 'https://ex.com' });
  const browser = container.querySelector('.editor-browser')!;
  await act(async () => browser.setAttribute('data-scaled-browser-layout', ''));
  await waitFor(() =>
    expect(session.updateView).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: PANE.width, contentScale: 0.5 }),
      true,
      [],
    ),
  );
  await act(async () => browser.removeAttribute('data-scaled-browser-layout'));
  await waitFor(() =>
    expect(session.updateView).toHaveBeenLastCalledWith(
      {
        x: 0,
        y: 0,
        width: PANE.width,
        height: PANE.height,
        bottomCornerRadius: expect.any(Number),
      },
      true,
      [],
    ),
  );
});

it('publishes pending browser geometry when its window becomes hidden', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  const { session } = await renderBrowser({ url: 'https://ex.com' });
  session.updateView.mockClear();
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockReturnValue(
    new DOMRect(20, 30, 600, 400),
  );
  await act(async () => window.dispatchEvent(new Event('resize')));
  expect(session.updateView).not.toHaveBeenCalled();

  hidden.mockReturnValue(true);
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(session.updateView).toHaveBeenLastCalledWith(
    expect.objectContaining({ x: 20, y: 30, width: 600, height: 400 }),
    true,
    [],
  );
});

it('tracks and clears a moving panel cutout without resizing the Browser', async () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const { session } = await renderBrowser({ url: 'https://ex.com' });
  const overlay = document.createElement('div');
  overlay.setAttribute('data-browser-animated-overlay', '');
  overlay.style.pointerEvents = 'none';
  const bounds = vi
    .spyOn(overlay, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(10, 20, 420, 500));
  const expectCutout = (width: number) =>
    expect(session.updateView).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: PANE.width, height: PANE.height }),
      true,
      [expect.objectContaining({ kind: 'cutout', interactive: false, width })],
    );
  document.body.append(overlay);
  try {
    await waitFor(() => expectCutout(420));
    bounds.mockReturnValue(new DOMRect(30, 20, 240, 300));
    await waitFor(() => expectCutout(240));
  } finally {
    overlay.remove();
  }
  await waitFor(() =>
    expect(session.updateView).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: PANE.width, height: PANE.height }),
      true,
      [],
    ),
  );
});

it('toggles select mode from the toolbar', async () => {
  const { user, session } = await renderBrowser({
    url: 'https://ex.com',
    picking: false,
  });
  const toggle = screen.getByRole('button', { name: 'Select element' });
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
  await user.click(toggle);
  expect(session.setPicking).toHaveBeenCalledWith(true);
});

it('has no picked-element row; the actions live in the page', async () => {
  await renderBrowser({ url: 'https://ex.com', selection: PICKED });
  expect(
    screen.queryByRole('toolbar', { name: 'Selected element' }),
  ).toBeNull();
  expect(screen.queryByRole('button', { name: 'Insert' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Clear selection' })).toBeNull();
  screen.getByRole('button', { name: 'Insert page' });
  screen.getByRole('button', { name: 'Select element' });
});

it('inserts the selection at the pane size when the page pill asks', async () => {
  capture.mockResolvedValue({
    ok: true,
    ir: IR,
    name: 'Get started',
    warnings: [],
  });
  const { press, main } = await renderBrowser({
    url: 'https://ex.com',
    selection: PICKED,
  });
  await press('insert');
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith('Inserted “Get started”', {}),
  );
  expect(capture).toHaveBeenCalledWith(...pageCaptureArgs('selection'));
  expect(capture.mock.calls[0]![1].selection).toEqual(PICKED);
  expect(insert).toHaveBeenCalledWith(main, IR);
});

it('says nothing was inserted when the held frame was deleted meanwhile', async () => {
  capture.mockResolvedValue({
    ok: true,
    ir: IR,
    name: 'Example',
    warnings: [],
  });
  insert.mockResolvedValue([]);
  const { session, user } = await renderBrowser({ url: 'https://ex.com' });
  await user.click(screen.getByRole('button', { name: 'Insert page' }));
  await waitFor(() =>
    expect(session.setPickerBusy).toHaveBeenLastCalledWith(false),
  );
  expect(insert).toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});

it('keeps the pill busy for the whole insert, from capture through the editor insert', async () => {
  const order: string[] = [];
  capture.mockImplementation(async () => {
    order.push('capture');
    return { ok: true, ir: IR, name: 'Get started', warnings: [] };
  });
  insert.mockImplementation(async () => {
    order.push('insert');
    return [];
  });
  const { session, press } = await renderBrowser({
    url: 'https://ex.com',
    selection: PICKED,
  });
  session.setPickerBusy.mockImplementation(async (busy: boolean) => {
    order.push(`busy:${busy}`);
  });
  await press('insert');
  await waitFor(() => expect(order).toContain('busy:false'));
  expect(order).toEqual(['busy:true', 'capture', 'insert', 'busy:false']);
});

it('says it is still working when a pill press arrives during a capture', async () => {
  let finish!: () => void;
  capture.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () =>
          resolve({ ok: true, ir: IR, name: 'Get started', warnings: [] });
      }),
  );
  const { session, press } = await renderBrowser({
    url: 'https://ex.com',
    selection: PICKED,
  });
  await press('insert');
  await press('copy');
  expect(toast).toHaveBeenCalledWith(
    'Still working on the previous capture…',
    {},
  );
  expect(capture).toHaveBeenCalledTimes(1);
  finish();
  await waitFor(() =>
    expect(session.setPickerBusy).toHaveBeenLastCalledWith(false),
  );
  expect(copy).not.toHaveBeenCalled();
});

it('marks the pill busy around a pill copy and the toolbar Insert page too', async () => {
  capture.mockResolvedValue({
    ok: true,
    ir: IR,
    name: 'Example',
    warnings: [],
  });
  const { session, press, user } = await renderBrowser({
    url: 'https://ex.com',
    selection: PICKED,
  });
  await press('copy');
  await waitFor(() => expect(copy).toHaveBeenCalled());
  await waitFor(() =>
    expect(session.setPickerBusy.mock.calls).toEqual([[true], [false]]),
  );
  await user.click(screen.getByRole('button', { name: 'Insert page' }));
  await waitFor(() =>
    expect(session.setPickerBusy.mock.calls).toEqual([
      [true],
      [false],
      [true],
      [false],
    ]),
  );
});

it('stops listening to the pill once the browser is gone', async () => {
  const { actionListeners, unmount } = await renderBrowser({
    url: 'https://ex.com',
    selection: PICKED,
  });
  expect(actionListeners.size).toBe(1);
  unmount();
  expect(actionListeners.size).toBe(0);
});

it('inserts the whole page from the toolbar', async () => {
  capture.mockResolvedValue({
    ok: true,
    ir: IR,
    name: 'Example',
    warnings: [],
  });
  const { user } = await renderBrowser({ url: 'https://ex.com' });
  await user.click(screen.getByRole('button', { name: 'Insert page' }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith('Inserted “Example”', {}),
  );
  // The pane's size goes along; captureFromBrowser swaps in the insert
  // viewport for a whole page and keeps the pane's density.
  expect(capture).toHaveBeenCalledWith(...pageCaptureArgs('page'));
});

it('cannot insert a page on a host without hidden capture', async () => {
  delete getClientHost().browser;
  await renderBrowser({ url: 'https://ex.com' });
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Insert page' })
      .disabled,
  ).toBe(true);
});

it('copies the selection when the page pill asks, without touching the web clipboard', async () => {
  capture.mockResolvedValue({
    ok: true,
    ir: IR,
    name: 'Get started',
    warnings: [],
  });
  const { press } = await renderBrowser({
    url: 'https://ex.com',
    selection: PICKED,
  });
  await press('copy');
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      'Copied “Get started” — paste with ⌘V',
      expect.anything(),
    ),
  );
  // Native already emptied the system pasteboard for this press.
  expect(begin).not.toHaveBeenCalled();
  expect(capture).toHaveBeenCalledWith(...pageCaptureArgs('selection'));
  expect(copy).toHaveBeenCalledWith(IR);
});

it('keeps the selection when the element is not on a fresh load', async () => {
  capture.mockResolvedValue({
    ok: false,
    message: "This element isn't on a fresh load of the page.",
  });
  const { press, session } = await renderBrowser({
    url: 'https://ex.com',
    selection: PICKED,
  });
  await press('insert');
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      "This element isn't on a fresh load of the page.",
      { severity: 'error' },
    ),
  );
  expect(session.clearSelection).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});

it('reports a capture that throws', async () => {
  capture.mockRejectedValue(new Error('Too many fonts on this page.'));
  const { user } = await renderBrowser({ url: 'https://ex.com' });
  await user.click(screen.getByRole('button', { name: 'Insert page' }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith('Too many fonts on this page.', {
      severity: 'error',
    }),
  );
  expect(insert).not.toHaveBeenCalled();
});

it('offers copy but disables insert when only the hidden Main canvas is open', async () => {
  capture.mockResolvedValue({
    ok: true,
    ir: IR,
    name: 'Example',
    warnings: [],
  });
  const { press, user } = await renderBrowser(
    { url: 'https://ex.com', selection: PICKED },
    { managed: true },
  );
  const insertButton = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Insert page',
  });
  expect(insertButton.disabled).toBe(true);
  expect(insertButton.getAttribute('aria-description')).toMatch(
    /open an editable canvas.*split/i,
  );
  await user.hover(insertButton.parentElement!);
  const tooltip = await screen.findByRole('tooltip', { hidden: true });
  expect(tooltip.textContent).toMatch(/open an editable canvas.*split/i);
  await press('insert');
  expect(capture).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
  await press('copy');
  await waitFor(() => expect(copy).toHaveBeenCalledWith(IR));
});

it.skipIf(!SPACES_ENABLED).each(['page', 'selection'] as const)(
  'asks for a canvas before capturing the %s when both canvases are visible',
  async (target) => {
    capture.mockResolvedValue({
      ok: true,
      ir: IR,
      name: 'Example',
      warnings: [],
    });
    const { doc, openCanvas, press, user } = await renderBrowser(
      { url: 'https://ex.com', selection: PICKED },
      { managed: true },
    );
    const first = doc.addPage('Design');
    const second = doc.addPage('Review');
    let chosen!: CanvasSession;
    act(() => {
      openCanvas('design', 'space-2', first);
      chosen = openCanvas('review', 'space-3', second);
    });

    const toolbar = screen.getByRole('button', { name: 'Insert page' });
    expect(toolbar.getAttribute('aria-haspopup')).toBe('dialog');
    if (target === 'page') await user.click(toolbar);
    else await press('insert');
    expect(toolbar.getAttribute('aria-expanded')).toBe('true');
    const chooser = within(
      await screen.findByRole('dialog', { name: 'Choose a canvas' }),
    );
    const workspace = doc.getWorkspaceMeta().workspaceName;
    chooser.getByRole('button', { name: `Design, ${workspace}` });
    expect(capture).not.toHaveBeenCalled();
    await user.click(
      chooser.getByRole('button', { name: `Review, ${workspace}` }),
    );
    await waitFor(() => expect(insert).toHaveBeenCalledWith(chosen, IR));
    expect(capture).toHaveBeenCalledWith(...pageCaptureArgs(target));
  },
);

it.skipIf(!SPACES_ENABLED)(
  'drops a pending capture when its chosen canvas is replaced in the pane',
  async () => {
    let answer!: (out: Awaited<ReturnType<typeof captureFromBrowser>>) => void;
    capture.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const { doc, openCanvas, user } = await renderBrowser(
      { url: 'https://ex.com' },
      { managed: true },
    );
    const first = doc.addPage('Design');
    const second = doc.addPage('Review');
    act(() => {
      openCanvas('design', 'space-2', first);
    });
    await user.click(screen.getByRole('button', { name: 'Insert page' }));
    await waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    act(() => {
      openCanvas('review', 'space-2', second);
    });

    answer({ ok: true, ir: IR, name: 'Example', warnings: [] });
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        'The canvas is no longer available. Try inserting again.',
        { severity: 'error' },
      ),
    );
    expect(insert).not.toHaveBeenCalled();
  },
);

it('captures the page ahead of the click on a host that can, and inserts that capture', async () => {
  const host = {
    ...browserHost,
    maxCaptureSessions: 2,
    capturePage: vi.fn(async () => ({
      ok: true as const,
      layerTree: { root: {}, assets: [] },
      warnings: [],
    })),
    prepareCapture: vi.fn(),
  };
  Object.assign(getClientHost(), { browser: host });
  // The real request goes to whatever the view hands captureFromBrowser to capture with.
  capture.mockImplementation(async (source, state, captureTarget, pane) => {
    const built = browserCaptureRequest(state, captureTarget, pane);
    if (!built.ok) return built;
    const result = await source.capturePage!(built.request);
    return result.ok
      ? { ok: true, ir: IR, name: 'Example', warnings: [] }
      : { ok: false, message: result.message };
  });
  const { user, main } = await renderBrowser({ url: 'https://ex.com' });
  await waitFor(() => expect(host.capturePage).toHaveBeenCalledTimes(1), {
    timeout: 3_000,
  });
  await user.click(screen.getByRole('button', { name: 'Insert page' }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith('Inserted “Example”', {}),
  );
  // The click was answered by the capture made ahead of it.
  expect(host.capturePage).toHaveBeenCalledTimes(1);
  expect(insert).toHaveBeenCalledWith(main, IR);
});

it('says nothing about a capture the closed tab cancelled', async () => {
  let answer!: (out: Awaited<ReturnType<typeof captureFromBrowser>>) => void;
  capture.mockImplementation(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  const { user, unmount } = await renderBrowser({ url: 'https://ex.com' });
  await user.click(screen.getByRole('button', { name: 'Insert page' }));
  await waitFor(() => expect(capture).toHaveBeenCalled());
  // Closing the tab cancels the capture under way.
  unmount();
  answer({ ok: false, message: 'The capture was cancelled.' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(toast).not.toHaveBeenCalled();
});

it('captures the page ahead again at a new density when the window moves to another display', async () => {
  const host = {
    ...browserHost,
    maxCaptureSessions: 2,
    capturePage: vi.fn(async () => ({
      ok: true as const,
      layerTree: { root: {}, assets: [] },
      warnings: [],
    })),
    prepareCapture: vi.fn(),
  };
  Object.assign(getClientHost(), { browser: host });
  await renderBrowser({ url: 'https://ex.com' });
  await waitFor(() => expect(host.capturePage).toHaveBeenCalledTimes(1), {
    timeout: 3_000,
  });
  expect(host.capturePage).toHaveBeenLastCalledWith(
    expect.objectContaining({
      viewport: expect.objectContaining({ pixelRatio: 2 }),
    }),
  );
  // Same pane, another display.
  vi.stubGlobal('devicePixelRatio', 1);
  window.dispatchEvent(new Event('resize'));
  await waitFor(() => expect(host.capturePage).toHaveBeenCalledTimes(2), {
    timeout: 3_000,
  });
  expect(host.capturePage).toHaveBeenLastCalledWith(
    expect.objectContaining({
      viewport: expect.objectContaining({ pixelRatio: 1 }),
    }),
  );
});
