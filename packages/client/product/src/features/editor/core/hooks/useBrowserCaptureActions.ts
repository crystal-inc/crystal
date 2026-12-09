import { useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { CaptureTarget } from '@repo/web-capture/bridge/protocol';
import type {
  BrowserHost,
  BrowserPickerAction,
  BrowserSession,
  BrowserState,
} from '@/platform/BrowserHost';
import { captureFromBrowser } from '@/features/editor/core/browser/captureFromBrowser';
import type { BrowserTabCapturer } from '@/features/editor/core/editor-space/editorSpace';
import {
  createBrowserCaptureSource,
  type BrowserCaptureSource,
  type BrowserPaneView,
} from '@/features/editor/core/browser/browserCaptureSource';
import {
  browserCaptureDestinations,
  subscribeBrowserCaptureDestinations,
  type BrowserCaptureDestination,
} from '@/features/editor/core/browser/browserCaptureTarget';
import { insertCapturedLayers } from '@/features/editor/core/operations/insertCapturedLayers';
import { copyCapturedLayers } from '@/features/editor/core/clipboard/importedClipboardSnapshot';
import type { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';

type BrowserCaptureBusy = CaptureTarget | 'copy' | null;

export const BROWSER_INSERT_NO_CANVAS =
  'Open an editable canvas beside the browser using Split.';
const DESTINATION_CHANGED =
  'The canvas is no longer available. Try inserting again.';
const FAILED = 'Could not capture from the browser.';
const STILL_WORKING = 'Still working on the previous capture…';

type InsertRequest = {
  readonly target: CaptureTarget;
  readonly state: BrowserState;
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
  browserViewId: string,
  readPane: () => Omit<BrowserPaneView, 'shown'>,
  /** Hears the pane as the browser surface measures it, from the current view on. */
  subscribeView?: (listener: (view: BrowserPaneView) => void) => () => void,
  /** Hands the tab's capture source to the browser tool, and `null` once it is gone. */
  publishSource?: (source: BrowserTabCapturer | null) => void,
) {
  const [busy, setBusy] = useState<BrowserCaptureBusy>(null);
  const [choice, setChoice] = useState<
    | (InsertRequest & { destinations: readonly BrowserCaptureDestination[] })
    | null
  >(null);
  const subscribeDestinations = useCallback(
    (changed: () => void) =>
      subscribeBrowserCaptureDestinations(editor, browserViewId, changed),
    [editor, browserViewId],
  );
  const getDestinations = () =>
    browserCaptureDestinations(editor, browserViewId);
  const getChoices = () => {
    const destinations = getDestinations();
    return editor?.panelSpace ? destinations : destinations.slice(0, 1);
  };
  const destinationCount = useSyncExternalStore(
    subscribeDestinations,
    () => getChoices().length,
  );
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
    publishSource?.(
      created
        ? {
            capturePage: (request) => created.capturePage(request),
            pane: readPane,
          }
        : null,
    );
    return () => {
      gone.current = true;
      publishSource?.(null);
      unsubscribe?.();
      created?.dispose();
      if (source.current === created) source.current = null;
    };
  });

  const capture = async (
    target: CaptureTarget,
    state = session.getSnapshot(),
  ) => {
    const out = await captureFromBrowser(
      source.current ?? host,
      state,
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

  const insertInto = (
    { target, state }: InsertRequest,
    destination: BrowserCaptureDestination,
  ) => {
    setChoice(null);
    const stillVisible = () =>
      getDestinations().some(
        ({ canvas, page }) =>
          canvas === destination.canvas && page === destination.page,
      );
    if (!stillVisible()) {
      notify(DESTINATION_CHANGED, { severity: 'error' });
      return;
    }
    const current = session.getSnapshot();
    if (current.documentId !== state.documentId || current.url !== state.url) {
      notify('The browser page changed. Try inserting again.', {
        severity: 'error',
      });
      return;
    }
    void run(target, async () => {
      const out = await capture(target, state);
      if (!out) return;
      if (!stillVisible()) {
        notify(DESTINATION_CHANGED, { severity: 'error' });
        return;
      }
      const inserted = await insertCapturedLayers(destination.canvas, out.ir);
      // The user deleted the held frame meanwhile: nothing was placed.
      if (inserted.length === 0) return;
      notify(`Inserted “${out.name}”`, {});
    });
  };

  const insert = (target: CaptureTarget) => {
    if (running.current) return;
    const destinations = getChoices();
    const request = { target, state: session.getSnapshot() };
    if (destinations.length > 1) {
      setChoice({ ...request, destinations });
    } else if (destinations[0]) {
      insertInto(request, destinations[0]);
    } else {
      notify(BROWSER_INSERT_NO_CANVAS, { severity: 'error' });
    }
  };
  const chooseDestination = (destination: BrowserCaptureDestination) => {
    if (!choice || running.current) return;
    insertInto(choice, destination);
  };

  /**
   * Publish the picked element on the canvas clipboard. Native has already
   * emptied the system pasteboard for the pill press that asks for this, so an
   * older external copy cannot shadow the next ⌘V.
   */
  const copy = (): Promise<void> => {
    if (running.current) return Promise.resolve();
    setChoice(null);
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

  return {
    busy,
    destinationCount,
    destinationChoices: choice?.destinations ?? null,
    chooseDestination,
    dismissChoice: () => setChoice(null),
    insert,
    listenToPicker,
  };
}
