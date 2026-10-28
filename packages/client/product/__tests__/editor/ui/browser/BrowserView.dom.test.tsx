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
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { BrowserView } from '@/features/editor/ui/editor/components/BrowserView';
import {
  browserCaptureRequest,
  captureFromBrowser,
} from '@/features/editor/core/browser/captureFromBrowser';
import { browserCaptureTarget } from '@/features/editor/core/browser/browserCaptureTarget';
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
vi.mock('@/features/editor/core/browser/browserCaptureTarget', () => ({
  browserCaptureTarget: vi.fn(),
}));
vi.mock('@/features/editor/core/operations/insertCapturedLayers', () => ({
  insertCapturedLayers: vi.fn(),
}));
vi.mock('@/features/editor/core/clipboard/importedClipboardSnapshot', () => ({
  beginClipboardCopy: vi.fn(),
  copyCapturedLayers: vi.fn(),
}));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));

const capture = vi.mocked(captureFromBrowser);
const target = vi.mocked(browserCaptureTarget);
const insert = vi.mocked(insertCapturedLayers);
const begin = vi.mocked(beginClipboardCopy);
const copy = vi.mocked(copyCapturedLayers);
const toast = vi.mocked(notify);

const IR = {
  pages: [],
  assets: new Map(),
  warnings: [],
} as unknown as SourceImportIR;
const CANVAS = { canvas: true } as unknown as CanvasSession;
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
  insert.mockResolvedValue([]);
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
    act(() => {
      for (const listener of actionListeners) listener(action);
    });
  return { session, press, actionListeners };
}

/** The content request a tab owner hands the view, over one fake engine session. */
async function renderBrowser(overrides: Partial<BrowserState>) {
  const { session, press, actionListeners } = fakeSession(overrides);
  const navigate = vi.fn(async (_target: unknown) => true);
  const runtime = { session, sessionId: 'session-1' };
  const request = {
    adapter: {},
    descriptor: { viewId: 'browser-1' },
    signal: new AbortController().signal,
    getRuntimeSnapshot: () => runtime,
    getSnapshot: session.getSnapshot,
    subscribe: () => () => {},
    start: () => {},
    navigate,
    retry: async () => {},
    subscribeFocusAddress: () => () => {},
  } as unknown as BrowserContentRequest;
  const rendered = await renderWithDoc(<BrowserView request={request} />);
  return { ...rendered, session, press, actionListeners, navigate };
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
  target.mockReturnValue(CANVAS);
  const { press } = await renderBrowser({
    url: 'https://ex.com',
    selection: PICKED,
  });
  await press('insert');
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith('Inserted “Get started”', {}),
  );
  expect(capture).toHaveBeenCalledWith(...pageCaptureArgs('selection'));
  expect(capture.mock.calls[0]![1].selection).toEqual(PICKED);
  expect(insert).toHaveBeenCalledWith(CANVAS, IR);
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
  target.mockReturnValue(CANVAS);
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
  target.mockReturnValue(CANVAS);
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
  target.mockReturnValue(CANVAS);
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
  target.mockReturnValue(CANVAS);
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
  target.mockReturnValue(CANVAS);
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
  target.mockReturnValue(CANVAS);
  const { user } = await renderBrowser({ url: 'https://ex.com' });
  await user.click(screen.getByRole('button', { name: 'Insert page' }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith('Too many fonts on this page.', {
      severity: 'error',
    }),
  );
  expect(insert).not.toHaveBeenCalled();
});

it('refuses to insert without a canvas', async () => {
  capture.mockResolvedValue({
    ok: true,
    ir: IR,
    name: 'Example',
    warnings: [],
  });
  target.mockReturnValue(null);
  const { user } = await renderBrowser({ url: 'https://ex.com' });
  await user.click(screen.getByRole('button', { name: 'Insert page' }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      'Open a canvas beside the browser to insert.',
      { severity: 'error' },
    ),
  );
  expect(capture).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});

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
  target.mockReturnValue(CANVAS);
  const { user } = await renderBrowser({ url: 'https://ex.com' });
  await waitFor(() => expect(host.capturePage).toHaveBeenCalledTimes(1), {
    timeout: 3_000,
  });
  await user.click(screen.getByRole('button', { name: 'Insert page' }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith('Inserted “Example”', {}),
  );
  // The click was answered by the capture made ahead of it.
  expect(host.capturePage).toHaveBeenCalledTimes(1);
  expect(insert).toHaveBeenCalledWith(CANVAS, IR);
});

it('says nothing about a capture the closed tab cancelled', async () => {
  let answer!: (out: Awaited<ReturnType<typeof captureFromBrowser>>) => void;
  capture.mockImplementation(
    () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
  );
  target.mockReturnValue(CANVAS);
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
