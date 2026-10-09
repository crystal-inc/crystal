import { z } from 'zod';
import type { ReactNode } from 'react';
import {
  normalizeBrowserUrl,
  type BrowserHost,
  type BrowserSession,
  type BrowserState,
} from '@/platform/BrowserHost';
import type {
  EditorContentAdapter,
  EditorViewDescriptor,
} from '../editor-space/editorSpace';
import type { SavedEditorTab } from '../storage/editorSpaceStorage';
import type { EditorPaneContent } from '../workspace/EditorSpaceContext';

const browserUrl = z.string().transform((value, context) => {
  try {
    return normalizeBrowserUrl(value);
  } catch (error) {
    context.addIssue({
      code: 'custom',
      message:
        error instanceof Error ? error.message : 'Invalid browser address.',
    });
    return z.NEVER;
  }
});
const resourceSchema = z.object({
  kind: z.literal('browser'),
  key: z.string().min(1),
});
const savedStateSchema = z.object({
  url: browserUrl.nullable(),
  requestedUrl: browserUrl.nullable().optional(),
});

export interface BrowserContentRequest {
  readonly adapter: EditorContentAdapter;
  readonly descriptor: EditorViewDescriptor;
  readonly signal: AbortSignal;
  getSession(): BrowserSession | null;
  getSessionIdentity(): string;
  getSnapshot(): BrowserState;
  subscribe(listener: () => void): () => void;
  start(onOpenUrl: (url: string) => void): void;
  navigate(url: string): Promise<boolean>;
  retry(): Promise<void>;
  subscribeFocusAddress(listener: () => void): () => void;
}

/** Restore the last observed engine URL. Native history and profiles are engine-owned. */
export function restoreBrowserContent(
  saved: SavedEditorTab,
  host: BrowserHost | undefined,
  render: (request: BrowserContentRequest) => ReactNode,
): EditorPaneContent | null {
  if (!host || !resourceSchema.safeParse(saved.descriptor.resource).success)
    return null;
  const state = savedStateSchema.safeParse(saved.viewState);
  if (!state.success) return null;
  const controller = new AbortController();
  const descriptor = saved.descriptor;
  const initial: BrowserState = {
    url: state.data.url,
    title: saved.title ?? 'Browser',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    error: null,
    errorUrl: null,
    notice: null,
    focused: false,
    profilePersistent: false,
  };
  let session: BrowserSession | null = null;
  let requestedUrl = state.data.requestedUrl ?? initial.url;
  let sessionIdentity = '';
  let creationFailed = false;
  let popup: ((url: string) => void) | undefined;
  const addressListeners = new Set<() => void>();
  let unsubscribe: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const getSnapshot = () => session?.getSnapshot() ?? initial;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const createSession = (url: string | null) => {
    creationFailed = false;
    sessionIdentity = crypto.randomUUID();
    const created = host.create({
      id: sessionIdentity,
      initialUrl: url,
      onOpenUrl: (value) => {
        if (!controller.signal.aborted) popup?.(value);
      },
      onFocusAddress: () => {
        for (const listener of addressListeners) listener();
      },
    });
    session = created;
    unsubscribe = created.subscribe(notify);
    void created.readiness.catch(() => {
      if (session === created && !controller.signal.aborted) {
        creationFailed = true;
        notify();
      }
    });
    notify();
  };
  const adapter: EditorContentAdapter = {
    descriptor,
    signal: controller.signal,
    commands: {},
    release() {},
    captureViewState: () => ({
      url: getSnapshot().url,
      requestedUrl: getSnapshot().errorUrl ?? requestedUrl,
    }),
    subscribeViewState: subscribe,
    getMetadata: getSnapshot,
    subscribeMetadata: subscribe,
  };
  const request: BrowserContentRequest = {
    adapter,
    descriptor,
    signal: controller.signal,
    getSession: () => session,
    getSessionIdentity: () => sessionIdentity,
    getSnapshot,
    subscribe,
    subscribeFocusAddress(listener) {
      addressListeners.add(listener);
      return () => {
        addressListeners.delete(listener);
      };
    },
    async navigate(url) {
      if (controller.signal.aborted) return false;
      const parsed = browserUrl.safeParse(url);
      if (parsed.success) {
        requestedUrl = parsed.data;
        notify();
      }
      await session?.navigate(url);
      return parsed.success;
    },
    async retry() {
      if (controller.signal.aborted) return;
      const target =
        getSnapshot().errorUrl ?? getSnapshot().url ?? requestedUrl;
      if (creationFailed) {
        unsubscribe?.();
        void session?.close();
        createSession(target);
      } else if (target) await session?.navigate(target);
      else await session?.reload();
    },
    start(onOpenUrl) {
      if (session || controller.signal.aborted) return;
      // Native creation is a mount event, never a side effect of restoring during render.
      popup = onOpenUrl;
      createSession(initial.url ?? requestedUrl);
    },
  };
  return {
    adapter,
    title: initial.title,
    render: render(request),
    close() {
      if (controller.signal.aborted) return;
      controller.abort();
      unsubscribe?.();
      listeners.clear();
      addressListeners.clear();
      void session?.close();
    },
  };
}

export function createBrowserContent(
  host: BrowserHost | undefined,
  render: (request: BrowserContentRequest) => ReactNode,
  initialUrl: string | null = null,
): EditorPaneContent | null {
  const viewId = crypto.randomUUID();
  return restoreBrowserContent(
    {
      descriptor: {
        viewId,
        paneId: 'side',
        resource: { kind: 'browser', key: viewId },
      },
      title: 'Browser',
      viewState: { url: initialUrl },
    },
    host,
    render,
  );
}
