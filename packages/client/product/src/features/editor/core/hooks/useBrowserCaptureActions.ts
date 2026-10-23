import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { CaptureTarget } from '@repo/web-capture/bridge/protocol';
import type {
  BrowserHost,
  BrowserPickerAction,
  BrowserSession,
} from '@/platform/BrowserHost';
import { captureFromBrowser } from '@/features/editor/core/browser/captureFromBrowser';
import {
  createBrowserCaptureSource,
  type BrowserCaptureSource,
  type BrowserPaneView,
} from '@/features/editor/core/browser/browserCaptureSource';
import { browserCaptureTarget } from '@/features/editor/core/browser/browserCaptureTarget';
import { insertCapturedLayers } from '@/features/editor/core/operations/insertCapturedLayers';
import { copyCapturedLayers } from '@/features/editor/core/clipboard/importedClipboardSnapshot';
import type { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';

export type BrowserCaptureBusy = CaptureTarget | 'copy' | null;

const NO_CANVAS = 'Open a canvas beside the browser to insert.';
const FAILED = 'Could not capture from the browser.';
const STILL_WORKING = 'Still working on the previous capture…';

/** The browser pane's size in CSS px and the display's density, read at capture time. */
export type BrowserPaneViewport = {
  width: number;
  height: number;
  pixelRatio: number;
};

/**
 * Insert or copy what the built-in browser shows, through the host's hidden
 * capture of a fresh load. The toolbar inserts the whole page; the picker's
 * pill inside the page asks for the picked element through `session.onAction`,
 * which is captured at the pane's size so it lays out as the user saw it. One
 * capture runs at a time; every outcome, including an unexpected rejection,
 * ends in a toast.
 *
 * While the tab is mounted, captures are started ahead of the click
 * (`createBrowserCaptureSource`): the loaded page for Insert page, and a
 * prepared load for the picker's elements. A click then waits only for the
 * part not done yet, under the same busy state; background work reports
 * nothing of its own. `subscribeView` hands it the pane as the surface measures it.
 */
export function useBrowserCaptureActions(
  host: Pick<
    BrowserHost,
    'capturePage' | 'prepareCapture' | 'maxCaptureSessions'
  >,
  session: BrowserSession,
  editor: ReturnType<typeof useEditorSpace>,
  readPane: () => BrowserPaneViewport,
  /** Hears the pane as the browser surface measures it, from the current view on. */
  subscribeView?: (listener: (view: BrowserPaneView) => void) => () => void,
) {
  const [busy, setBusy] = useState<BrowserCaptureBusy>(null);
  // The state value lags a re-render; the ref guards a second click in the same tick.
  const running = useRef(false);
  const source = useRef<BrowserCaptureSource | null>(null);
  /** The tab is gone: what is still in flight finishes silently, for nobody. */
  const gone = useRef(false);
  useMountEffect(() => {
    gone.current = false;
    const created = createBrowserCaptureSource(host, session);
    source.current = created;
    const unsubscribe = created
      ? subscribeView?.((view) => created.setView(view))
      : undefined;
    return () => {
      gone.current = true;
      unsubscribe?.();
      created?.dispose();
      if (source.current === created) source.current = null;
    };
  });

  const capture = async (target: CaptureTarget) => {
    const out = await captureFromBrowser(
      source.current ?? host,
      session.getSnapshot(),
      target,
      readPane(),
    );
    // Closing the tab cancels its capture; nobody is left to tell.
    if (gone.current) return null;
    if (out.ok) return out;
    notify(out.message, { severity: 'error' });
    return null;
  };

  const run = async (
    kind: CaptureTarget | 'copy',
    work: () => Promise<void>,
  ) => {
    running.current = true;
    setBusy(kind);
    // The pill stays busy for the whole operation, not just the in-page
    // capture: the insert or copy that follows it runs here, in the editor.
    void session.setPickerBusy?.(true);
    try {
      await work();
    } catch (error) {
      if (!gone.current)
        notify(error instanceof Error ? error.message : FAILED, {
          severity: 'error',
        });
    } finally {
      running.current = false;
      setBusy(null);
      void session.setPickerBusy?.(false);
    }
  };

  const insert = (target: CaptureTarget): Promise<void> => {
    if (running.current) return Promise.resolve();
    return run(target, async () => {
      const canvas = browserCaptureTarget(editor);
      if (!canvas) {
        notify(NO_CANVAS, { severity: 'error' });
        return;
      }
      const out = await capture(target);
      if (!out) return;
      await insertCapturedLayers(canvas, out.ir);
      notify(`Inserted “${out.name}”`, {});
    });
  };

  /**
   * Publish the picked element on the canvas clipboard. Native has already
   * emptied the system pasteboard for the pill press that asks for this, so an
   * older external copy cannot shadow the next ⌘V.
   */
  const copy = (): Promise<void> => {
    if (running.current) return Promise.resolve();
    return run('copy', async () => {
      const out = await capture('selection');
      if (!out) return;
      copyCapturedLayers(out.ir);
      notify(`Copied “${out.name}” — paste with ⌘V`, {});
    });
  };

  /**
   * Ref callback for the browser's root element: listens to the picker pill for
   * as long as that element is mounted. A new callback every render makes React
   * swap the subscription, so a press always acts on the editor as it is now —
   * without an effect, and without writing a ref during render.
   */
  const listenToPicker = () =>
    session.onAction?.((action: BrowserPickerAction) => {
      // The host refuses presses while busy; one that slipped through says so
      // rather than vanishing.
      if (running.current) notify(STILL_WORKING, {});
      else void (action === 'insert' ? insert('selection') : copy());
    });

  return { busy, insert, listenToPicker };
}
