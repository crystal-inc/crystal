import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BrowserCaptureRequest,
  BrowserCaptureResult,
  BrowserPrepareRequest,
  BrowserState,
  PreparedBrowserCapture,
} from '@/platform/BrowserHost';
import {
  createBrowserCaptureSource,
  type BrowserPaneView,
} from '@/features/editor/core/browser/browserCaptureSource';
import {
  browserCaptureRequest,
  INSERT_PAGE_VIEWPORT,
} from '@/features/editor/core/browser/captureFromBrowser';
import { PAGE_PREWARM_DELAY_MS } from '@/features/editor/core/browser/pageCapturePrewarm';
import {
  ELEMENT_PREPARE_DELAY_MS,
  PREPARED_PAGE_IDLE_MS,
} from '@/features/editor/core/browser/elementCaptureWarmup';
import { MAX_KEPT_CAPTURE_BYTES } from '@/features/editor/core/browser/capturedPayload';

const PANE: BrowserPaneView = {
  width: 812,
  height: 640,
  pixelRatio: 2,
  shown: true,
};
const PICKED = {
  name: 'Get started',
  tag: 'button',
  path: 'main > button',
  rect: { x: 0, y: 0, width: 1, height: 1 },
};

/** A capture answer whose tree is recognisable by `tag`, weighing `bytes` of data. */
const captured = (tag: string, bytes = 10): BrowserCaptureResult => ({
  ok: true,
  layerTree: {
    tag,
    assets: [{ id: 'asset:0', dataUrl: 'x'.repeat(bytes) }],
  },
  warnings: [],
});
const failure = (
  error: 'capture-failed' | 'busy' | 'expired' | 'root-not-found',
) => ({ ok: false, error, message: error }) as const;

interface Pending<R> {
  readonly request: BrowserCaptureRequest | BrowserPrepareRequest;
  resolve(result: R): void;
  readonly aborted: () => boolean;
}

/** A host whose every capture and preparation waits until the test answers it. */
function fakeHost() {
  const pages: Pending<BrowserCaptureResult>[] = [];
  const prepares: Pending<
    { ok: true; prepared: PreparedBrowserCapture } | ReturnType<typeof failure>
  >[] = [];
  const roots: Pending<BrowserCaptureResult>[] = [];
  const closed: number[] = [];
  const pending = <R>(
    list: Pending<R>[],
    request: Pending<R>['request'],
    signal?: AbortSignal,
  ) =>
    new Promise<R>((resolve) => {
      list.push({ request, resolve, aborted: () => !!signal?.aborted });
      // A host answers `cancelled` once its signal ends the work, and closes its page.
      signal?.addEventListener('abort', () =>
        resolve({ ok: false, error: 'cancelled', message: 'cancelled' } as R),
      );
    });
  let prepared = 0;
  const host = {
    maxCaptureSessions: 2,
    capturePage: vi.fn((request: BrowserCaptureRequest) =>
      pending(pages, request, request.signal),
    ),
    prepareCapture: vi.fn((request: BrowserPrepareRequest) =>
      pending(prepares, request, request.signal),
    ),
  };
  /** A prepared page whose element captures wait for the test too. */
  const preparedPage = (): PreparedBrowserCapture => {
    const id = prepared++;
    return {
      captureRoot: vi.fn((root) =>
        pending(roots, { url: 'root', viewport: PANE, ...root } as never),
      ),
      close: vi.fn(async () => {
        closed.push(id);
      }),
    };
  };
  return { host, pages, prepares, roots, closed, preparedPage };
}

function fakeSession(initial: Partial<BrowserState> = {}) {
  let state: BrowserState = {
    url: 'https://ex.com/',
    title: 'Example',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    error: null,
    errorUrl: null,
    notice: null,
    focused: false,
    profilePersistent: true,
    documentId: 1,
    picking: false,
    selection: null,
    ...initial,
  };
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next: Partial<BrowserState>) {
      state = { ...state, ...next };
      for (const listener of listeners) listener();
    },
  };
}

const pageRequest = (state: Pick<BrowserState, 'url' | 'selection'>) => {
  const built = browserCaptureRequest(state, 'page', PANE);
  if (!built.ok) throw new Error(built.message);
  return built.request;
};
const elementRequest = (state: Pick<BrowserState, 'url' | 'selection'>) => {
  const built = browserCaptureRequest(state, 'selection', PANE);
  if (!built.ok) throw new Error(built.message);
  return built.request;
};

function setup(initial: Partial<BrowserState> = {}) {
  const fake = fakeHost();
  const session = fakeSession(initial);
  const source = createBrowserCaptureSource(fake.host, session)!;
  sources.push(source);
  return { ...fake, session, source };
}
const sources: { dispose(): void }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  for (const source of sources.splice(0)) source.dispose();
  vi.useRealTimers();
});

describe('Insert page, captured ahead of time', () => {
  it('captures a loaded page once it has been shown and stable, then answers the click from it', async () => {
    const { source, session, pages, host } = setup();
    source.setView(PANE);
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS - 1);
    expect(pages).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(pages).toHaveLength(1);
    // Exactly the request Insert page makes: the whole page at the insert viewport.
    expect(pages[0]!.request).toMatchObject({
      url: 'https://ex.com/',
      viewport: { ...INSERT_PAGE_VIEWPORT, pixelRatio: 2 },
    });
    expect(
      (pages[0]!.request as BrowserCaptureRequest).rootPath,
    ).toBeUndefined();
    pages[0]!.resolve(captured('ahead'));
    await expect(
      source.capturePage(pageRequest(session.getSnapshot())),
    ).resolves.toEqual(captured('ahead'));
    // A second click is answered from it too.
    await expect(
      source.capturePage(pageRequest(session.getSnapshot())),
    ).resolves.toEqual(captured('ahead'));
    expect(host.capturePage).toHaveBeenCalledTimes(1);
  });

  it('lets a click during the capture wait for that capture rather than start another', async () => {
    const { source, session, pages, host } = setup();
    source.setView(PANE);
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS);
    const click = source.capturePage(pageRequest(session.getSnapshot()));
    pages[0]!.resolve(captured('in flight'));
    await expect(click).resolves.toEqual(captured('in flight'));
    expect(host.capturePage).toHaveBeenCalledTimes(1);
  });

  it('starts nothing for a page still loading, an error page, no page, or a pane not shown', async () => {
    for (const state of [
      { loading: true },
      { error: 'Not found', errorUrl: 'https://ex.com/' },
      { url: null },
    ]) {
      const { source, pages } = setup(state);
      source.setView(PANE);
      await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS * 4);
      expect(pages).toHaveLength(0);
    }
    const hidden = setup();
    hidden.source.setView({ ...PANE, shown: false });
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS * 4);
    expect(hidden.pages).toHaveLength(0);
  });

  it('waits for the page to stop changing: a navigation restarts the delay', async () => {
    const { source, session, pages } = setup();
    source.setView(PANE);
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS - 100);
    session.set({ loading: true });
    session.set({ url: 'https://ex.com/next', documentId: 2, loading: false });
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS - 1);
    expect(pages).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(pages.map((page) => page.request.url)).toEqual([
      'https://ex.com/next',
    ]);
  });

  it('cancels and forgets the capture of a document the tab no longer shows', async () => {
    const { source, session, pages, host } = setup();
    source.setView(PANE);
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS);
    // A reload is a new document at the same address.
    session.set({ documentId: 2 });
    expect(pages[0]!.aborted()).toBe(true);
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS);
    expect(pages).toHaveLength(2);
    pages[1]!.resolve(captured('reloaded'));
    await expect(
      source.capturePage(pageRequest(session.getSnapshot())),
    ).resolves.toEqual(captured('reloaded'));
    expect(host.capturePage).toHaveBeenCalledTimes(2);
  });

  it('forgets a capture that completes after its document was left', async () => {
    const { source, session, pages, host } = setup();
    source.setView(PANE);
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS);
    const click = source.capturePage(pageRequest(session.getSnapshot()));
    // The user navigated while their click waited: it still gets its answer…
    session.set({ url: 'https://ex.com/next', documentId: 2 });
    expect(pages[0]!.aborted()).toBe(false);
    pages[0]!.resolve(captured('old page'));
    await expect(click).resolves.toEqual(captured('old page'));
    // …but the new document is not answered with it.
    const next = source.capturePage(pageRequest(session.getSnapshot()));
    await vi.advanceTimersByTimeAsync(0);
    expect(host.capturePage).toHaveBeenCalledTimes(2);
    pages[1]!.resolve(captured('new page'));
    await expect(next).resolves.toEqual(captured('new page'));
  });

  it('cancels the capture when the tab closes', async () => {
    const { source, pages } = setup();
    source.setView(PANE);
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS);
    source.dispose();
    expect(pages[0]!.aborted()).toBe(true);
  });

  it('keeps no page heavier than the cache allows, though the click still gets it', async () => {
    const { source, session, pages, host } = setup();
    source.setView(PANE);
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS);
    const heavy = captured('heavy', MAX_KEPT_CAPTURE_BYTES + 1);
    pages[0]!.resolve(heavy);
    await expect(
      source.capturePage(pageRequest(session.getSnapshot())),
    ).resolves.toEqual(heavy);
    void source.capturePage(pageRequest(session.getSnapshot()));
    await vi.advanceTimersByTimeAsync(0);
    expect(host.capturePage).toHaveBeenCalledTimes(2);
  });

  it('never reports a background failure: the click gets an attempt of its own', async () => {
    const { source, session, pages, host } = setup();
    source.setView(PANE);
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS);
    pages[0]!.resolve(failure('capture-failed'));
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS * 4);
    // Not retried in the background either.
    expect(host.capturePage).toHaveBeenCalledTimes(1);
    const click = source.capturePage(pageRequest(session.getSnapshot()));
    await vi.advanceTimersByTimeAsync(0);
    expect(host.capturePage).toHaveBeenCalledTimes(2);
    pages[1]!.resolve(captured('second try'));
    await expect(click).resolves.toEqual(captured('second try'));
  });

  it('captures afresh for a click at another density than the one captured ahead', async () => {
    const { source, session, pages, host } = setup();
    source.setView(PANE);
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS);
    pages[0]!.resolve(captured('2x'));
    const built = browserCaptureRequest(session.getSnapshot(), 'page', {
      ...PANE,
      pixelRatio: 1,
    });
    const click = source.capturePage(
      built.ok ? built.request : pageRequest(session.getSnapshot()),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(host.capturePage).toHaveBeenCalledTimes(2);
    pages[1]!.resolve(captured('1x'));
    await expect(click).resolves.toEqual(captured('1x'));
  });
});

describe('the picker, over a prepared page', () => {
  it('prepares the page at the pane size once the picker is on, and captures each pick from it', async () => {
    const { source, session, prepares, roots, preparedPage, host } = setup();
    source.setView(PANE);
    session.set({ picking: true });
    await vi.advanceTimersByTimeAsync(ELEMENT_PREPARE_DELAY_MS);
    expect(prepares).toHaveLength(1);
    expect(prepares[0]!.request).toMatchObject({
      url: 'https://ex.com/',
      viewport: { width: PANE.width, height: PANE.height, pixelRatio: 2 },
    });
    const page = preparedPage();
    prepares[0]!.resolve({ ok: true, prepared: page });
    session.set({ selection: PICKED });
    const pick = source.capturePage(elementRequest(session.getSnapshot()));
    await vi.advanceTimersByTimeAsync(0);
    expect(page.captureRoot).toHaveBeenCalledWith({
      path: 'main > button',
      tag: 'button',
    });
    roots[0]!.resolve(captured('button'));
    await expect(pick).resolves.toEqual(captured('button'));
    // Copy after Insert of the same element reuses it.
    await expect(
      source.capturePage(elementRequest(session.getSnapshot())),
    ).resolves.toEqual(captured('button'));
    expect(page.captureRoot).toHaveBeenCalledTimes(1);
    expect(host.capturePage).not.toHaveBeenCalledWith(
      expect.objectContaining({ rootPath: 'main > button' }),
    );
  });

  it("keeps the element's fresh-load answer: an element not on the prepared page is refused", async () => {
    const { source, session, prepares, roots, preparedPage } = setup();
    source.setView(PANE);
    session.set({ picking: true, selection: PICKED });
    await vi.advanceTimersByTimeAsync(ELEMENT_PREPARE_DELAY_MS);
    prepares[0]!.resolve({ ok: true, prepared: preparedPage() });
    const pick = source.capturePage(elementRequest(session.getSnapshot()));
    await vi.advanceTimersByTimeAsync(0);
    roots[0]!.resolve(failure('root-not-found'));
    await expect(pick).resolves.toEqual(failure('root-not-found'));
  });

  it('closes the prepared page when the picker goes off, the pane resizes or the page changes', async () => {
    for (const change of [
      (s: ReturnType<typeof setup>) => s.session.set({ picking: false }),
      (s: ReturnType<typeof setup>) =>
        s.source.setView({ ...PANE, width: 900 }),
      (s: ReturnType<typeof setup>) => s.session.set({ documentId: 2 }),
      (s: ReturnType<typeof setup>) =>
        s.source.setView({ ...PANE, shown: false }),
    ]) {
      const run = setup();
      run.source.setView(PANE);
      run.session.set({ picking: true });
      await vi.advanceTimersByTimeAsync(ELEMENT_PREPARE_DELAY_MS);
      const page = run.preparedPage();
      run.prepares[0]!.resolve({ ok: true, prepared: page });
      await vi.advanceTimersByTimeAsync(0);
      change(run);
      await vi.advanceTimersByTimeAsync(0);
      expect(page.close).toHaveBeenCalled();
    }
  });

  it('cancels a preparation still loading when it is no longer wanted', async () => {
    const { source, session, prepares } = setup();
    source.setView(PANE);
    session.set({ picking: true });
    await vi.advanceTimersByTimeAsync(ELEMENT_PREPARE_DELAY_MS);
    session.set({ picking: false });
    expect(prepares[0]!.aborted()).toBe(true);
  });

  it('forgets the picks of a page left behind', async () => {
    const { source, session, prepares, roots, preparedPage } = setup();
    source.setView(PANE);
    session.set({ picking: true, selection: PICKED });
    await vi.advanceTimersByTimeAsync(ELEMENT_PREPARE_DELAY_MS);
    prepares[0]!.resolve({ ok: true, prepared: preparedPage() });
    const first = source.capturePage(elementRequest(session.getSnapshot()));
    await vi.advanceTimersByTimeAsync(0);
    roots[0]!.resolve(captured('old document'));
    await first;
    session.set({ documentId: 2, selection: PICKED });
    await vi.advanceTimersByTimeAsync(ELEMENT_PREPARE_DELAY_MS);
    prepares[1]!.resolve({ ok: true, prepared: preparedPage() });
    const second = source.capturePage(elementRequest(session.getSnapshot()));
    await vi.advanceTimersByTimeAsync(0);
    roots[1]!.resolve(captured('new document'));
    await expect(second).resolves.toEqual(captured('new document'));
  });

  it('captures from a fresh load when the prepared page has expired, and prepares it again', async () => {
    const { source, session, prepares, roots, pages, preparedPage } = setup();
    source.setView(PANE);
    session.set({ picking: true, selection: PICKED });
    await vi.advanceTimersByTimeAsync(ELEMENT_PREPARE_DELAY_MS);
    prepares[0]!.resolve({ ok: true, prepared: preparedPage() });
    const pick = source.capturePage(elementRequest(session.getSnapshot()));
    await vi.advanceTimersByTimeAsync(0);
    roots[0]!.resolve(failure('expired'));
    await vi.advanceTimersByTimeAsync(0);
    expect(
      pages.map((page) => (page.request as BrowserCaptureRequest).rootPath),
    ).toEqual(['main > button']);
    pages[0]!.resolve(captured('fresh'));
    await expect(pick).resolves.toEqual(captured('fresh'));
    await vi.advanceTimersByTimeAsync(ELEMENT_PREPARE_DELAY_MS);
    // The page captured ahead of Insert page took the lane the expired page let go; the new
    // preparation follows it.
    for (const page of pages.slice(1)) page.resolve(captured('whole page'));
    await vi.advanceTimersByTimeAsync(0);
    expect(prepares).toHaveLength(2);
  });

  it('closes a prepared page nobody captures from for a long time', async () => {
    const { source, session, prepares, preparedPage } = setup();
    source.setView(PANE);
    session.set({ picking: true });
    await vi.advanceTimersByTimeAsync(ELEMENT_PREPARE_DELAY_MS);
    const page = preparedPage();
    prepares[0]!.resolve({ ok: true, prepared: page });
    await vi.advanceTimersByTimeAsync(PREPARED_PAGE_IDLE_MS);
    expect(page.close).toHaveBeenCalled();
  });
});

describe('the background lane', () => {
  it("holds one background capture at a time, the picker's before a page's, and leaves a session for clicks", async () => {
    const { source, session, pages, prepares } = setup();
    source.setView(PANE);
    session.set({ picking: true });
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS);
    // The picker's preparation went first; the page capture waits for the lane.
    expect(prepares).toHaveLength(1);
    expect(pages).toHaveLength(0);
    // A click on Insert page meanwhile does not wait for the picker: it captures on its own.
    const click = source.capturePage(pageRequest(session.getSnapshot()));
    await vi.advanceTimersByTimeAsync(0);
    expect(pages).toHaveLength(1);
    pages[0]!.resolve(captured('clicked'));
    await expect(click).resolves.toEqual(captured('clicked'));
  });

  it('shares the lane between the tabs of one host', async () => {
    const fake = fakeHost();
    const first = fakeSession();
    const second = fakeSession({ url: 'https://other.example/' });
    const a = createBrowserCaptureSource(fake.host, first)!;
    const b = createBrowserCaptureSource(fake.host, second)!;
    sources.push(a, b);
    a.setView(PANE);
    b.setView(PANE);
    await vi.advanceTimersByTimeAsync(PAGE_PREWARM_DELAY_MS);
    expect(fake.pages).toHaveLength(1);
    fake.pages[0]!.resolve(captured('first'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.pages).toHaveLength(2);
  });

  it('runs nothing in the background on a host with no session to spare', async () => {
    const fake = fakeHost();
    expect(
      createBrowserCaptureSource(
        { ...fake.host, maxCaptureSessions: 1 },
        fakeSession(),
      ),
    ).toBeNull();
    expect(
      createBrowserCaptureSource(
        { capturePage: fake.host.capturePage },
        fakeSession(),
      ),
    ).toBeNull();
  });
});
