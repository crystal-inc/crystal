import { expect, it, vi } from 'vitest';
import {
  createBrowserPreviewContent,
  createBrowserContent,
  restoreBrowserContent,
  type BrowserContentRequest,
} from '@/features/editor/core/browser/browserContent';
import type { BrowserHost, BrowserState } from '@/platform/BrowserHost';

it('owns a local frame document in a browser tab and releases its guest on close', async () => {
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
  const host: BrowserHost = {
    openExternal: vi.fn(async () => {}),
    create: vi.fn(() => ({
      readiness: Promise.resolve(),
      getSnapshot: () => state,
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
  const content = createBrowserPreviewContent(
    host,
    (next) => {
      request = next;
      return null;
    },
    document,
  )!;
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
});

it('keeps a preview ephemeral during initialization and after native creation failure', async () => {
  const blank: BrowserState = {
    url: null,
    title: '',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    error: 'Guest unavailable',
    errorUrl: null,
    notice: null,
    focused: false,
    profilePersistent: false,
    documentId: 0,
    picking: false,
    selection: null,
  };
  const host: BrowserHost = {
    openExternal: async () => {},
    create: () => ({
      readiness: Promise.reject(new Error('Guest unavailable')),
      getSnapshot: () => blank,
      subscribe: () => () => {},
      navigate: async () => {},
      back: async () => {},
      forward: async () => {},
      reload: async () => {},
      stop: async () => {},
      focus: async () => {},
      updateView: async () => {},
      close: async () => {},
    }),
  };
  let request!: BrowserContentRequest;
  const content = createBrowserPreviewContent(
    host,
    (next) => {
      request = next;
      return null;
    },
    { html: '<title>Hero</title>', title: 'Hero' },
  )!;
  request.start(() => {});
  expect(content.adapter.captureViewState!()).toMatchObject({ preview: true });
  await request.getRuntimeSnapshot().session!.readiness.catch(() => {});
  const saved = content.adapter.captureViewState!();
  expect(saved).toMatchObject({ preview: true });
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
});

it.each(['browser', 'canvas-preview', 'restored-browser'] as const)(
  'publishes stable metadata for a %s and replaces it only when its displayed fields change',
  async (kind) => {
    let native: BrowserState = {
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
    let content =
      kind === 'canvas-preview'
        ? createBrowserPreviewContent(host, render, {
            title: 'Canvas preview',
            html: '<main>Preview</main>',
          })!
        : createBrowserContent(host, render, null, { workspaceId: 'canvas' })!;
    if (kind === 'restored-browser') {
      const saved = {
        descriptor: {
          ...content.adapter.descriptor,
          resource: { ...content.adapter.descriptor.resource },
        },
        title: content.title,
        viewState: content.adapter.captureViewState!(),
      };
      content.close();
      content = restoreBrowserContent(saved, host, render)!;
    }
    try {
      const initial = content.adapter.getMetadata!();
      expect(content.adapter.getMetadata!()).toBe(initial);
      request.start(() => {});
      await request.getRuntimeSnapshot().session!.readiness;
      const loaded = content.adapter.getMetadata!();
      expect(loaded).toEqual({
        title: 'Page title',
        loading: false,
      });
      expect(content.adapter.getMetadata!()).toBe(loaded);
      const publish = (change: Partial<BrowserState>) => {
        native = { ...native, ...change };
        for (const listener of listeners) listener();
      };
      publish({ focused: true });
      expect(content.adapter.getMetadata!()).toBe(loaded);
      publish({ title: 'Renamed page' });
      const renamed = content.adapter.getMetadata!();
      expect(renamed.title).toBe('Renamed page');
      expect(renamed).not.toBe(loaded);
      publish({ loading: true });
      const loading = content.adapter.getMetadata!();
      expect(loading).not.toBe(renamed);
      expect(loading.loading).toBe(true);
      expect(renamed.loading).toBe(false);
      expect(content.adapter.getMetadata!()).toBe(loading);
      content.close();
      expect(listeners.size).toBe(0);
      expect(content.adapter.getMetadata!()).toBe(initial);
      publish({ title: 'Late native update', loading: false });
      expect(content.adapter.getMetadata!()).toBe(initial);
    } finally {
      content.close();
    }
  },
);
