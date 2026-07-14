import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { resetPluginBridgeForTests } from '@/features/plugin-host/core/bridge';
import { usePluginHostStore } from '@/features/plugin-host/core/pluginHostStore';
import { PluginsView } from '@/features/plugin-host/ui/PluginsView';
import { renderWithDoc } from '../_test-utils';

/**
 * R4c — the plugin panel end-to-end (layer E). The load-bearing proofs:
 *  1. Running a plugin mounts a SANDBOXED iframe (its UI host).
 *  2. A UI→main message whose `source` IS the iframe drives the full
 *     MAIN ↔ UI ↔ scene loop → a rect lands in the doc.
 *  3. A message from a FOREIGN source is dropped by the bridge (never writes).
 *  4. Close tears the iframe down + clears the shown-UI state.
 *
 * jsdom does NOT execute the iframe's own scripts, so we drive the UI→main hop by
 * dispatching a `MessageEvent` whose `source` is the iframe's `contentWindow`
 * (mirroring the R4b bridge test) — exactly the payload the real button's
 * `parent.postMessage({ pluginMessage }, '*')` would send.
 */

/** Seed the stores the surface reads/writes resolve against (mirrors pluginBackend.test). */
function seedStores(doc: WorkspaceDoc): string {
  const pageId = doc.getPages()[0]!.id;
  useActivePageStore.setState({ activePageId: pageId });
  useSceneStore.setState({ graph: doc.getPage(pageId)!.sceneGraph });
  useSelectionStore.setState({ selectedIds: [], hoveredId: null });
  return pageId;
}

const rectCount = (doc: WorkspaceDoc, pageId: string): number =>
  [...doc.getPage(pageId)!.sceneGraph.getAllNodes().values()].filter((n) => n.type === 'rect').length;

/** Force `event.source` on a real MessageEvent (jsdom drops non-window sources from the init dict). */
function messageFrom(source: unknown, data: unknown): MessageEvent {
  const ev = new MessageEvent('message', { data });
  Object.defineProperty(ev, 'source', { value: source, configurable: true });
  return ev;
}

afterEach(() => {
  cleanup();
  resetPluginBridgeForTests();
  usePluginHostStore.setState({ openPluginId: null, ui: null });
});

describe('PluginPanel — run a plugin end-to-end', () => {
  it('mounts a sandboxed iframe (allow-scripts, no allow-same-origin) when a plugin runs', async () => {
    let pageId = '';
    const { user } = await renderWithDoc(<PluginsView />, {
      setup: (doc) => {
        pageId = seedStores(doc);
      },
    });

    await user.click(screen.getByRole('button', { name: /run sample/i }));

    const iframe = (await screen.findByTitle('Sample plugin')) as HTMLIFrameElement;
    expect(iframe.tagName).toBe('IFRAME');
    const sandbox = iframe.getAttribute('sandbox') ?? '';
    expect(sandbox).toContain('allow-scripts');
    // Inline-HTML (figma) plugins stay at the strongest tier — no same-origin,
    // no popups, no top-navigation.
    expect(sandbox).not.toContain('allow-same-origin');
    expect(sandbox).not.toContain('allow-popups');
    expect(sandbox).not.toContain('allow-top-navigation');
    expect(iframe.getAttribute('srcdoc')).toBeTruthy();
    expect(pageId).not.toBe('');
  });

  it('a UI-source message drives MAIN → creates a rect in the doc', async () => {
    let doc!: WorkspaceDoc;
    let pageId = '';
    const rendered = await renderWithDoc(<PluginsView />, {
      setup: (d) => {
        doc = d;
        pageId = seedStores(d);
      },
    });

    await rendered.user.click(screen.getByRole('button', { name: /run sample/i }));
    const iframe = (await screen.findByTitle('Sample plugin')) as HTMLIFrameElement;

    expect(rectCount(doc, pageId)).toBe(0);

    // The iframe's window IS what PluginIframe registered with the bridge, so this
    // message passes the source-identity filter → reaches figma.ui.onmessage.
    window.dispatchEvent(messageFrom(iframe.contentWindow, { pluginMessage: { type: 'create-rect' } }));

    await waitFor(() => expect(rectCount(doc, pageId)).toBe(1));
  });

  it('a FOREIGN-source message is dropped by the bridge — no rect written', async () => {
    let doc!: WorkspaceDoc;
    let pageId = '';
    const rendered = await renderWithDoc(<PluginsView />, {
      setup: (d) => {
        doc = d;
        pageId = seedStores(d);
      },
    });

    await rendered.user.click(screen.getByRole('button', { name: /run sample/i }));
    await screen.findByTitle('Sample plugin');

    // A window that is NOT our registered iframe → source-identity mismatch → drop.
    const foreign = {} as Window;
    window.dispatchEvent(messageFrom(foreign, { pluginMessage: { type: 'create-rect' } }));

    // The drop is synchronous in the bridge; give any (non-existent) async path a
    // few ticks to be sure nothing lands.
    await new Promise((r) => setTimeout(r, 20));
    expect(rectCount(doc, pageId)).toBe(0);
  });

  it('Close tears down the iframe and clears the shown-UI state', async () => {
    const { user } = await renderWithDoc(<PluginsView />, { setup: seedStores });

    await user.click(screen.getByRole('button', { name: /run sample/i }));
    await screen.findByTitle('Sample plugin');

    await user.click(screen.getByRole('button', { name: /close sample/i }));

    await waitFor(() => expect(screen.queryByTitle('Sample plugin')).toBeNull());
    expect(usePluginHostStore.getState().ui).toBeNull();
    expect(usePluginHostStore.getState().openPluginId).toBeNull();
  });
});
