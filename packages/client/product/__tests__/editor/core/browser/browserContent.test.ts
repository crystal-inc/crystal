import { expect, it, vi } from 'vitest';
import {
  createBrowserPreviewContent,
  createBrowserContent,
  restoreBrowserContent,
  type BrowserContentRequest,
} from '@/features/editor/core/browser/browserContent';
import type { BrowserHost, BrowserState } from '@/platform/BrowserHost';

it('keeps preview HTML ephemeral through native creation, close, and a failed start', async () => {
  const closed = vi.fn(async () => {});
  const state: BrowserState = {
    url: null,
    previewTitle: 'Hero',
    title: 'Hero',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    error: null,
    errorUrl: null,
    notice: null,
    focused: false,
    profilePersistent: false,
    documentId: 0,
    picking: false,
    selection: null,
  };
  let nativeFailure: Error | undefined = undefined;
  const host: BrowserHost = {
    openExternal: vi.fn(async () => {}),
    create: vi.fn(() => ({
      readiness: nativeFailure
        ? Promise.reject(nativeFailure)
        : Promise.resolve(),
      getSnapshot: () =>
        nativeFailure ? { ...state, error: nativeFailure.message } : state,
      subscribe: () => () => {},
      navigate: async () => {},
      back: async () => {},
      forward: async () => {},
      reload: async () => {},
      stop: async () => {},
      focus: async () => {},
      updateView: async () => {},
      close: closed,
    })),
  };
  let request!: BrowserContentRequest;
  const document = {
    title: 'Hero',
    html: '<!doctype html><title>Hero</title><main>Text</main>',
  };
  const preview = () =>
    createBrowserPreviewContent(
      host,
      (next) => {
        request = next;
        return null;
      },
      document,
    )!;
  const content = preview();
  expect(content.adapter.descriptor.resource.kind).toBe('browser');
  expect(content.adapter.descriptor.paneId).toBe('side');
  expect(host.create).not.toHaveBeenCalled();
  request.start(() => {});
  await request.getRuntimeSnapshot().session!.readiness;
  expect(host.create).toHaveBeenCalledWith(
    expect.objectContaining({ initialUrl: null, initialHtml: document }),
  );
  const saved = content.adapter.captureViewState!();
  expect(JSON.stringify(saved)).not.toContain(document.html);
  expect(
    restoreBrowserContent(
      {
        descriptor: {
          ...content.adapter.descriptor,
          resource: { ...content.adapter.descriptor.resource },
        },
        title: 'Hero',
        viewState: saved,
      },
      host,
      () => null,
    ),
  ).toBeNull();
  content.close();
  expect(closed).toHaveBeenCalledOnce();
  expect(host.openExternal).not.toHaveBeenCalled();

  nativeFailure = new Error('Guest unavailable');
  const unavailable = preview();
  request.start(() => {});
  expect(unavailable.adapter.captureViewState!()).toMatchObject({
    preview: true,
  });
  await expect(request.getRuntimeSnapshot().session!.readiness).rejects.toBe(
    nativeFailure,
  );
  const failedSaved = unavailable.adapter.captureViewState!();
  expect(failedSaved).toMatchObject({ preview: true });
  expect(
    restoreBrowserContent(
      {
        descriptor: {
          ...unavailable.adapter.descriptor,
          resource: { ...unavailable.adapter.descriptor.resource },
        },
        title: 'Hero',
        viewState: failedSaved,
      },
      host,
      () => null,
    ),
  ).toBeNull();
  unavailable.close();
});

it('persists the code project identity without keeping a stale preview URL', async () => {
  const host: BrowserHost = { openExternal: async () => {}, create: vi.fn() };
  let request!: BrowserContentRequest;
  const content = createBrowserContent(
    host,
    (next) => {
      request = next;
      return null;
    },
    null,
    {
      workspaceId: 'canvas',
      codeProject: { id: 'project', name: 'Storefront' },
      paneId: 'main',
    },
  )!;
  await request.navigate('http://localhost:54321');
  const saved = content.adapter.captureViewState!();
  if (saved === null || typeof saved !== 'object')
    throw new Error('Expected a saved browser view state');
  expect(saved).toEqual({
    url: null,
    workspaceId: 'canvas',
    codeProject: { id: 'project', name: 'Storefront' },
  });
  expect(content.adapter.getMetadata?.().title).toBe('Storefront');
  expect(host.create).not.toHaveBeenCalled();
  let restored!: BrowserContentRequest;
  const next = restoreBrowserContent(
    {
      descriptor: {
        ...content.adapter.descriptor,
        resource: { ...content.adapter.descriptor.resource },
      },
      title: 'Storefront',
      viewState: {
        ...saved,
        url: 'http://localhost:59999',
        requestedUrl: 'http://localhost:58888',
      },
    },
    host,
    (value) => {
      restored = value;
      return null;
    },
  )!;
  expect(restored.workspaceId).toBe('canvas');
  expect(restored.codeProject).toEqual({ id: 'project', name: 'Storefront' });
  expect(restored.getSnapshot().url).toBeNull();
  expect(next.adapter.browser?.codeProject?.id).toBe('project');
  content.close();
  next.close();
});

it.each(['browser', 'project', 'canvas-preview'] as const)(
  'publishes stable metadata throughout the %s lifecycle, including supported restoration',
  async (kind) => {
    const initialNative: BrowserState = {
      url: null,
      title: 'Page title',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      error: null,
      errorUrl: null,
      notice: null,
      focused: false,
      profilePersistent: false,
      documentId: 0,
      picking: false,
      selection: null,
    };
    let native = initialNative;
    const listeners = new Set<() => void>();
    const host: BrowserHost = {
      async openExternal() {},
      create: () => ({
        readiness: Promise.resolve(),
        getSnapshot: () => native,
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        async navigate() {},
        async back() {},
        async forward() {},
        async reload() {},
        async stop() {},
        async focus() {},
        async updateView() {},
        async close() {},
      }),
    };
    let request!: BrowserContentRequest;
    const render = (next: BrowserContentRequest) => {
      request = next;
      return null;
    };
    const project = kind === 'project';
    const content =
      kind === 'canvas-preview'
        ? createBrowserPreviewContent(host, render, {
            title: 'Canvas preview',
            html: '<main>Preview</main>',
          })!
        : createBrowserContent(host, render, null, {
            workspaceId: 'canvas',
            ...(project
              ? { codeProject: { id: 'project', name: 'Storefront' } }
              : {}),
          })!;
    const assertMetadata = async (browser: typeof content) => {
      const initial = browser.adapter.getMetadata!();
      expect(browser.adapter.getMetadata!()).toBe(initial);
      request.start(() => {});
      await request.getRuntimeSnapshot().session!.readiness;
      const loaded = browser.adapter.getMetadata!();
      expect(loaded).toEqual({
        title: project ? 'Storefront' : 'Page title',
        loading: false,
      });
      expect(browser.adapter.getMetadata!()).toBe(loaded);
      const publish = (change: Partial<BrowserState>) => {
        native = { ...native, ...change };
        for (const listener of listeners) listener();
      };
      publish({ focused: true });
      expect(browser.adapter.getMetadata!()).toBe(loaded);
      publish({ title: 'Renamed page' });
      const renamed = browser.adapter.getMetadata!();
      expect(renamed.title).toBe(project ? 'Storefront' : 'Renamed page');
      if (project) expect(renamed).toBe(loaded);
      else expect(renamed).not.toBe(loaded);
      publish({ loading: true });
      const loading = browser.adapter.getMetadata!();
      expect(loading).not.toBe(renamed);
      expect(loading.loading).toBe(true);
      expect(renamed.loading).toBe(false);
      expect(browser.adapter.getMetadata!()).toBe(loading);
      browser.close();
      expect(listeners.size).toBe(0);
      expect(browser.adapter.getMetadata!()).toBe(initial);
      publish({ title: 'Late native update', loading: false });
      expect(browser.adapter.getMetadata!()).toBe(initial);
    };
    try {
      const saved = {
        descriptor: {
          ...content.adapter.descriptor,
          resource: { ...content.adapter.descriptor.resource },
        },
        title: content.title,
        viewState: content.adapter.captureViewState!(),
      };
      await assertMetadata(content);
      if (kind !== 'canvas-preview') {
        native = initialNative;
        const restored = restoreBrowserContent(saved, host, render)!;
        try {
          await assertMetadata(restored);
        } finally {
          restored.close();
        }
      }
    } finally {
      content.close();
    }
  },
);
