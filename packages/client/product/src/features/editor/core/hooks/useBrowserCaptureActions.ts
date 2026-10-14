import { useRef, useState } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { CaptureTarget } from '@repo/web-capture/bridge/protocol';
import type { BrowserSession } from '@/platform/BrowserHost';
import { captureFromBrowser } from '@/features/editor/core/browser/captureFromBrowser';
import { browserCaptureTarget } from '@/features/editor/core/browser/browserCaptureTarget';
import { insertCapturedLayers } from '@/features/editor/core/operations/insertCapturedLayers';
import {
  beginClipboardCopy,
  copyCapturedLayers,
} from '@/features/editor/core/clipboard/importedClipboardSnapshot';
import type { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';

export type BrowserCaptureBusy = CaptureTarget | 'copy' | null;

const NO_CANVAS = 'Open a canvas beside the browser to insert.';
const FAILED = 'Could not capture from the browser.';

const unloadedImages = (count: number) =>
  `${count} image${count === 1 ? ' was' : 's were'} not loaded`;

/**
 * Insert or copy what the built-in browser shows. One capture runs at a time;
 * every outcome, including an unexpected rejection, ends in a toast.
 */
export function useBrowserCaptureActions(
  session: BrowserSession,
  editor: ReturnType<typeof useEditorSpace>,
) {
  const [busy, setBusy] = useState<BrowserCaptureBusy>(null);
  // The state value lags a re-render; the ref guards a second click in the same tick.
  const running = useRef(false);

  const capture = async (target: CaptureTarget) => {
    const out = await captureFromBrowser(session, target);
    if (out.ok) return out;
    if (out.clearSelection) void session.clearSelection?.();
    notify(out.message, { error: true });
    return null;
  };

  const run = async (
    kind: CaptureTarget | 'copy',
    work: () => Promise<void>,
  ) => {
    running.current = true;
    setBusy(kind);
    try {
      await work();
    } catch (error) {
      notify(error instanceof Error ? error.message : FAILED, { error: true });
    } finally {
      running.current = false;
      setBusy(null);
    }
  };

  const insert = (target: CaptureTarget): Promise<void> => {
    if (running.current) return Promise.resolve();
    return run(target, async () => {
      const canvas = browserCaptureTarget(editor);
      if (!canvas) {
        notify(NO_CANVAS, { error: true });
        return;
      }
      const out = await capture(target);
      if (!out) return;
      await insertCapturedLayers(canvas, out.ir);
      const unloaded = out.unresolvedAssets
        ? ` · ${unloadedImages(out.unresolvedAssets)}`
        : '';
      notify(`Inserted “${out.name}”${unloaded}`, {});
    });
  };

  const copy = (): Promise<void> => {
    if (running.current) return Promise.resolve();
    // Must start inside the click, before any await: the platform checks user
    // activation when the clipboard write is requested.
    const cleared = beginClipboardCopy().then(
      () => true,
      () => false,
    );
    return run('copy', async () => {
      const out = await capture('selection');
      if (!out) return;
      copyCapturedLayers(out.ir);
      const message = `Copied “${out.name}” — paste with ⌘V`;
      notify(
        (await cleared)
          ? message
          : `${message} (couldn't clear the system clipboard; an older copy may paste instead)`,
        {},
      );
    });
  };

  return { busy, insert, copy };
}
