import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import type { SourceImportIR } from '@repo/engine/import';
import type { PickedElement } from '@repo/web-capture/bridge/protocol';
import type { BrowserSession, BrowserState } from '@/platform/BrowserHost';
import type { BrowserContentRequest } from '@/features/editor/core/browser/browserContent';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { BrowserView } from '@/features/editor/ui/editor/components/BrowserView';
import { captureFromBrowser } from '@/features/editor/core/browser/captureFromBrowser';
import { browserCaptureTarget } from '@/features/editor/core/browser/browserCaptureTarget';
import { insertCapturedLayers } from '@/features/editor/core/operations/insertCapturedLayers';
import {
  beginClipboardCopy,
  copyCapturedLayers,
} from '@/features/editor/core/clipboard/importedClipboardSnapshot';
import { notify } from '@repo/ui-kit/feedback/notify';
import { renderWithDoc } from '../../../_test-utils';

vi.mock('@/features/editor/core/browser/captureFromBrowser', () => ({
  captureFromBrowser: vi.fn(),
}));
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

beforeEach(() => {
  vi.clearAllMocks();
  begin.mockResolvedValue(undefined);
  insert.mockResolvedValue([]);
});
afterEach(() => cleanup());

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
    capture: vi.fn(),
  } satisfies BrowserSession;
  return session;
}

/** The content request a tab owner hands the view, over one fake engine session. */
async function renderBrowser(overrides: Partial<BrowserState>) {
  const session = fakeSession(overrides);
  const runtime = { session, sessionId: 'session-1' };
  const request = {
    adapter: {},
    descriptor: { viewId: 'browser-1' },
    signal: new AbortController().signal,
    getRuntimeSnapshot: () => runtime,
    getSnapshot: session.getSnapshot,
    subscribe: () => () => {},
    start: () => {},
    navigate: async () => true,
    retry: async () => {},
    subscribeFocusAddress: () => () => {},
  } as unknown as BrowserContentRequest;
  const rendered = await renderWithDoc(<BrowserView request={request} />);
  return { ...rendered, session };
}

it('shows the feature list before any page is open', async () => {
  await renderBrowser({ url: null });
  screen.getByRole('heading', { name: 'Search or enter a URL' });
  screen.getByText('Insert page');
  screen.getByText('Select element');
  const upcoming = screen.getByText('AI sees what you browse').closest('li');
  expect(upcoming?.getAttribute('aria-disabled')).toBe('true');
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Select element' })
      .disabled,
  ).toBe(true);
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Insert page' })
      .disabled,
  ).toBe(true);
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

it('shows the picked element in its own row', async () => {
  await renderBrowser({ url: 'https://ex.com', selection: PICKED });
  const bar = screen.getByRole('toolbar', { name: 'Selected element' });
  expect(bar.textContent).toContain('button · Get started');
});

it('clears the picked element from its row once picking is off', async () => {
  const { user, session } = await renderBrowser({
    url: 'https://ex.com',
    picking: false,
    selection: PICKED,
  });
  const bar = screen.getByRole('toolbar', { name: 'Selected element' });
  await user.click(within(bar).getByRole('button', { name: 'Clear selection' }));
  expect(session.clearSelection).toHaveBeenCalledTimes(1);
});

it('inserts the selection and reports unloaded images', async () => {
  capture.mockResolvedValue({
    ok: true,
    ir: IR,
    name: 'Get started',
    warnings: [],
    unresolvedAssets: 2,
  });
  target.mockReturnValue(CANVAS);
  const { user, session } = await renderBrowser({
    url: 'https://ex.com',
    selection: PICKED,
  });
  await user.click(screen.getByRole('button', { name: 'Insert' }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      'Inserted “Get started” · 2 images were not loaded',
      expect.anything(),
    ),
  );
  expect(capture).toHaveBeenCalledWith(session, 'selection');
  expect(insert).toHaveBeenCalledWith(CANVAS, IR);
});

it('inserts the whole page from the toolbar', async () => {
  capture.mockResolvedValue({
    ok: true,
    ir: IR,
    name: 'Example',
    warnings: [],
    unresolvedAssets: 1,
  });
  target.mockReturnValue(CANVAS);
  const { user, session } = await renderBrowser({ url: 'https://ex.com' });
  await user.click(screen.getByRole('button', { name: 'Insert page' }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      'Inserted “Example” · 1 image was not loaded',
      expect.anything(),
    ),
  );
  expect(capture).toHaveBeenCalledWith(session, 'page');
});

it('copies the selection, clearing the system clipboard before the capture settles', async () => {
  const order: string[] = [];
  begin.mockImplementation(() => {
    order.push('begin');
    return Promise.resolve();
  });
  capture.mockImplementation(async () => {
    order.push('capture');
    return {
      ok: true,
      ir: IR,
      name: 'Get started',
      warnings: [],
      unresolvedAssets: 0,
    };
  });
  const { user } = await renderBrowser({
    url: 'https://ex.com',
    selection: PICKED,
  });
  await user.click(screen.getByRole('button', { name: 'Copy' }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      'Copied “Get started” — paste with ⌘V',
      expect.anything(),
    ),
  );
  expect(order).toEqual(['begin', 'capture']);
  expect(copy).toHaveBeenCalledWith(IR);
});

it('still copies, with a warning, when the system clipboard could not be cleared', async () => {
  begin.mockRejectedValue(new Error('NotAllowedError'));
  capture.mockResolvedValue({
    ok: true,
    ir: IR,
    name: 'Get started',
    warnings: [],
    unresolvedAssets: 0,
  });
  const { user } = await renderBrowser({
    url: 'https://ex.com',
    selection: PICKED,
  });
  await user.click(screen.getByRole('button', { name: 'Copy' }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      "Copied “Get started” — paste with ⌘V (couldn't clear the system clipboard; an older copy may paste instead)",
      expect.anything(),
    ),
  );
  expect(copy).toHaveBeenCalledWith(IR);
});

it('clears a detached selection and explains why', async () => {
  capture.mockResolvedValue({
    ok: false,
    message: 'The selected element is no longer on the page.',
    clearSelection: true,
  });
  target.mockReturnValue(CANVAS);
  const { user, session } = await renderBrowser({
    url: 'https://ex.com',
    selection: PICKED,
  });
  await user.click(screen.getByRole('button', { name: 'Insert' }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      'The selected element is no longer on the page.',
      { error: true },
    ),
  );
  expect(session.clearSelection).toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});

it('reports a capture that throws', async () => {
  capture.mockRejectedValue(new Error('Too many fonts on this page.'));
  target.mockReturnValue(CANVAS);
  const { user } = await renderBrowser({ url: 'https://ex.com' });
  await user.click(screen.getByRole('button', { name: 'Insert page' }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith('Too many fonts on this page.', {
      error: true,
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
    unresolvedAssets: 0,
  });
  target.mockReturnValue(null);
  const { user } = await renderBrowser({ url: 'https://ex.com' });
  await user.click(screen.getByRole('button', { name: 'Insert page' }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith(
      'Open a canvas beside the browser to insert.',
      { error: true },
    ),
  );
  expect(capture).not.toHaveBeenCalled();
  expect(insert).not.toHaveBeenCalled();
});
