import { useCallback } from 'react';
import { vi } from 'vitest';
import { getClientHost } from '@/platform/clientHostRegistry';
import type { BrowserHost, BrowserState } from '@/platform/BrowserHost';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';

/** I/O-only guest fixture; tabs, split ownership and mount lifecycle remain production code. */
export function installEmbeddedBrowserFixture() {
  const client = getClientHost();
  const previous = client.browser;
  const close = vi.fn(async () => {});
  const create = vi.fn<BrowserHost['create']>((options) => {
    const state: BrowserState = {
      url: options.initialUrl ?? null,
      title: options.initialHtml?.title ?? 'Browser',
      ...(options.initialHtml
        ? { previewTitle: options.initialHtml.title }
        : {}),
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
    return {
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
      close,
    };
  });
  const openExternal = vi.fn(async () => {});
  client.browser = { create, openExternal };
  return {
    create,
    close,
    openExternal,
    restore() {
      client.browser = previous;
    },
  };
}

export function EmbeddedBrowserPaneProbe() {
  const editor = useEditorSpace();
  const side = editor?.side;
  const publish = editor?.publishOutlet;
  const outlet = useCallback(
    (node: HTMLDivElement | null) => publish?.('side', node),
    [publish],
  );
  return (
    <>
      <div ref={outlet} />
      <output aria-label='Browser pane'>{side?.title ?? 'No preview'}</output>
      {side && (
        <button onClick={() => editor?.close(side.adapter.descriptor.viewId)}>
          Close preview
        </button>
      )}
    </>
  );
}
