import type { CodeProjectBrowserReference } from '../code-projects/codeProjectPreviews';
import { createCacheScope } from '@repo/shared';
import { observeFeature } from '@/features/product-analytics/core/observe';
import {
  requestTabShortcut,
  requestCloseTab,
  requestOpenSpace,
  reportCommandModifier,
} from '../editor-tabs/tabShortcuts';
import { z } from 'zod';
import type { ReactNode } from 'react';
import {
  normalizeBrowserUrl,
  type BrowserHost,
  type BrowserHtmlDocument,
  type BrowserSession,
  type BrowserState,
} from '@/platform/BrowserHost';
import type {
  BrowserTabCapturer,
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
  preview: z.literal(false).optional(),
  workspaceId: z.string().min(1).optional(),
  codeProject: z
    .object({
      id: z.string().min(1),
      name: z.string().min(1),
      previewRecipe: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
      previewAttemptId: z.string().min(1).max(200).optional(),
    })
    .optional(),
});

/** Preview documents and project guests have identities separate from ordinary addresses. */
export function browserMatchesAddress(
  adapter: EditorContentAdapter,
  url: string | null,
): boolean {
  const state = savedStateSchema.safeParse(adapter.captureViewState?.());
  if (!state.success || state.data.codeProject) return false;
  const address = url === null ? null : browserUrl.safeParse(url).data;
  return (state.data.url ?? state.data.requestedUrl ?? null) === address;
}

export function isSavedBrowserPreview(tab: SavedEditorTab): boolean {
  const state = tab.viewState;
  return (
    tab.descriptor.resource.kind === 'browser' &&
    typeof state === 'object' &&
    state !== null &&
    'preview' in state &&
    state.preview === true
  );
}

/** Observable session ownership; React must subscribe to this value instead of reading a mutable getter during render. */
export interface BrowserRuntimeSnapshot {
  readonly session: BrowserSession | null;
  readonly sessionId: string;
}

export interface BrowserContentRequest {
  readonly workspaceId?: string;
  readonly codeProject?: CodeProjectBrowserReference;
  readonly adapter: EditorContentAdapter;
  readonly descriptor: EditorViewDescriptor;
  readonly signal: AbortSignal;
  getRuntimeSnapshot(): BrowserRuntimeSnapshot;
  getSnapshot(): BrowserState;
  subscribe(listener: () => void): () => void;
  start(onOpenUrl: (url: string) => void): void;
  navigate(url: string): Promise<boolean>;
  retry(): Promise<void>;
  subscribeFocusAddress(listener: () => void): () => void;
  /** The mounted view's capture source, answering from its prewarmed captures; `null` once gone. */
  publishCapturer(capturer: BrowserTabCapturer | null): void;
}

/** Restore the last observed engine URL. Native history and profiles are engine-owned. */
export function restoreBrowserContent(
  saved: SavedEditorTab,
  host: BrowserHost | undefined,
  render: (request: BrowserContentRequest) => ReactNode,
  workspaceId?: string,
): EditorPaneContent | null {
  if (!host || !resourceSchema.safeParse(saved.descriptor.resource).success)
    return null;
  const state = savedStateSchema.safeParse(saved.viewState);
  if (!state.success) return null;
  return ownBrowserContent(saved, host, render, {
    ...state.data,
    ...(state.data.codeProject ? { url: null, requestedUrl: undefined } : {}),
    workspaceId: state.data.workspaceId ?? workspaceId,
  });
}

function ownBrowserContent(
  saved: SavedEditorTab,
  host: BrowserHost,
  render: (request: BrowserContentRequest) => ReactNode,
  state: {
    url: string | null;
    requestedUrl?: string | null;
    workspaceId?: string;
    codeProject?: CodeProjectBrowserReference;
  },
  initialHtml?: BrowserHtmlDocument,
): EditorPaneContent {
  const controller = new AbortController();
  const descriptor = saved.descriptor;
  let initial: BrowserState = {
    url: state.url,
    title: saved.title ?? 'Browser',
    ...(initialHtml ? { previewTitle: initialHtml.title } : {}),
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
  let runtime: BrowserRuntimeSnapshot = { session: null, sessionId: '' };
  let requestedUrl = state.requestedUrl ?? initial.url;
  let creationFailed = false;
  let popup: ((url: string) => void) | undefined;
  let capturer: BrowserTabCapturer | null = null;
  const addressListeners = new Set<() => void>();
  let unsubscribe: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const getSnapshot = () => runtime.session?.getSnapshot() ?? initial;
  // One metadata snapshot per tab; native changes update it and closing the tab releases it.
  const metadataScope = createCacheScope();
  const metadata = metadataScope.slot({
    title: state.codeProject?.name ?? initial.title,
    loading: initial.loading,
  });
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const notify = () => {
    const snapshot = getSnapshot();
    // Only an observed web navigation replaces the owner-known local document.
    if (snapshot.url) initialHtml = undefined;
    const title = state.codeProject?.name ?? snapshot.title;
    if (
      metadata.current.title !== title ||
      metadata.current.loading !== snapshot.loading
    )
      metadata.current = { title, loading: snapshot.loading };
    for (const listener of listeners) listener();
  };
  const createSession = (url: string | null) => {
    creationFailed = false;
    const sessionId = crypto.randomUUID();
    const created = host.create({
      id: sessionId,
      initialUrl: initialHtml && url === null ? null : url,
      ...(initialHtml && url === null ? { initialHtml } : {}),
      onOpenUrl: (value) => {
        if (!controller.signal.aborted) popup?.(value);
      },
      onNewTab: requestOpenSpace,
      onSelectTab: requestTabShortcut,
      onCloseTab: requestCloseTab,
      onCommandModifier: reportCommandModifier,
      onFocusAddress: () => {
        for (const listener of addressListeners) listener();
      },
    });
    runtime = { session: created, sessionId };
    unsubscribe = created.subscribe(notify);
    void created.readiness.catch(() => {
      if (runtime.session === created && !controller.signal.aborted) {
        creationFailed = true;
        notify();
      }
    });
    notify();
  };
  const ensureSession = () => {
    if (!runtime.session && !controller.signal.aborted)
      createSession(initial.url ?? requestedUrl);
  };
  const adapter: EditorContentAdapter = {
    descriptor,
    signal: controller.signal,
    commands: {},
    browser: {
      workspaceId: state.workspaceId,
      codeProject: state.codeProject,
      getSnapshot,
      getSession: () => runtime.session,
      getCapturer: () => capturer,
      ensureSession,
      ...(initialHtml
        ? {
            refreshPreview: (document: BrowserHtmlDocument) => {
              if (
                controller.signal.aborted ||
                !initialHtml ||
                (initialHtml.html === document.html &&
                  initialHtml.title === document.title)
              )
                return;
              initialHtml = document;
              initial = {
                ...initial,
                title: document.title,
                previewTitle: document.title,
              };
              if (runtime.session) {
                unsubscribe?.();
                void runtime.session.close().catch(() => {});
                createSession(null);
              } else notify();
            },
          }
        : {}),
      subscribe,
    },
    release() {},
    captureViewState: () => {
      const snapshot = getSnapshot();
      return {
        url: state.codeProject ? null : snapshot.url,
        ...(state.codeProject
          ? { codeProject: state.codeProject }
          : { requestedUrl: snapshot.errorUrl ?? requestedUrl }),
        ...(state.workspaceId ? { workspaceId: state.workspaceId } : {}),
        ...(snapshot.previewTitle !== undefined ||
        (initialHtml && snapshot.url === null)
          ? { preview: true }
          : {}),
      };
    },
    subscribeViewState: subscribe,
    getMetadata: () => metadata.current,
    subscribeMetadata: subscribe,
  };
  const request: BrowserContentRequest = {
    ...(state.workspaceId ? { workspaceId: state.workspaceId } : {}),
    ...(state.codeProject ? { codeProject: state.codeProject } : {}),
    adapter,
    descriptor,
    signal: controller.signal,
    getRuntimeSnapshot: () => runtime,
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
      await runtime.session?.navigate(url);
      return parsed.success;
    },
    async retry() {
      if (controller.signal.aborted) return;
      const target =
        getSnapshot().errorUrl ?? getSnapshot().url ?? requestedUrl;
      if (creationFailed) {
        unsubscribe?.();
        // The session snapshot already reports terminal native close failures.
        void runtime.session?.close().catch(() => {});
        createSession(target);
      } else if (target) await runtime.session?.navigate(target);
      else await runtime.session?.reload();
    },
    publishCapturer(next) {
      capturer = controller.signal.aborted ? null : next;
    },
    start(onOpenUrl) {
      if (controller.signal.aborted) return;
      popup = onOpenUrl;
      ensureSession();
    },
  };
  return {
    adapter,
    title: initial.title,
    render: render(request),
    close() {
      if (controller.signal.aborted) return;
      controller.abort();
      capturer = null;
      initialHtml = undefined;
      unsubscribe?.();
      listeners.clear();
      metadataScope.dispose();
      addressListeners.clear();
      // The session snapshot already reports terminal native close failures.
      void runtime.session?.close().catch(() => {});
    },
  };
}

export function createBrowserContent(
  host: BrowserHost | undefined,
  render: (request: BrowserContentRequest) => ReactNode,
  initialUrl: string | null = null,
  options: {
    viewId?: string;
    workspaceId?: string;
    paneId?: string;
    codeProject?: CodeProjectBrowserReference;
  } = {},
): EditorPaneContent | null {
  observeFeature('browser');
  const viewId = options.viewId ?? crypto.randomUUID();
  return restoreBrowserContent(
    {
      descriptor: {
        viewId,
        paneId: options.paneId ?? 'side',
        resource: { kind: 'browser', key: viewId },
      },
      title: options.codeProject?.name ?? 'Browser',
      viewState: {
        url: options.codeProject ? null : initialUrl,
        ...(options.codeProject ? { codeProject: options.codeProject } : {}),
        ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
      },
    },
    host,
    render,
  );
}

/** Ephemeral frame snapshots never serialize HTML into saved editor layout storage. */
export function createBrowserPreviewContent(
  host: BrowserHost | undefined,
  render: (request: BrowserContentRequest) => ReactNode,
  document: BrowserHtmlDocument,
  options: { workspaceId?: string; paneId?: string; key?: string } = {},
): EditorPaneContent | null {
  if (!host) return null;
  const viewId = crypto.randomUUID();
  return ownBrowserContent(
    {
      descriptor: {
        viewId,
        paneId: options.paneId ?? 'side',
        resource: { kind: 'browser', key: options.key ?? viewId },
      },
      title: document.title,
      viewState: { url: null },
    },
    host,
    render,
    { url: null, workspaceId: options.workspaceId },
    document,
  );
}
