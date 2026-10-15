import {
  CaptureTimeoutError,
  DEFAULT_CAPTURE_LIMITS,
  type CaptureHost,
  type LoadedAssetKind,
  type LoadedStyleSheet,
} from '@repo/web-capture';

type NativeInvoke = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;

/** Native refused a result larger than the IPC cap (`capture-too-large`). */
export class CaptureTooLargeError extends Error {
  constructor() {
    super('the capture result exceeds the native transfer limit');
    this.name = 'CaptureTooLargeError';
  }
}

/**
 * Native's own cap on one `evaluate` (`MAX_EVALUATE_MS` in `capture_session.rs`). Each capture
 * step bounds itself well inside it; this only keeps a call from outliving the capture.
 */
const NATIVE_EVALUATE_MS = 120_000;
const EVALUATE_TIMEOUT_MS = Math.min(
  DEFAULT_CAPTURE_LIMITS.maxCaptureMs,
  NATIVE_EVALUATE_MS,
);

const NATIVE_KIND: Readonly<Record<LoadedAssetKind, string>> = {
  Image: 'image',
  Font: 'font',
  Stylesheet: 'stylesheet',
};

/**
 * A closure as native runs it: `await (source)(JSON.parse(argJson))`. esbuild's keepNames wraps
 * nested functions in `__name(...)`, a helper that lives in this module, not in the page; the
 * shim keeps it inside the serialized source (the server's `evaluateCaptureScript` does the same).
 */
function closureSource(fn: (arg: never) => unknown): string {
  return `((__name) => (${fn.toString()}))((target) => target)`;
}

/** UTF-8 text of a `data:` URL, or null when it is not one. */
function dataUrlText(dataUrl: string): string | null {
  const comma = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:') || comma < 0) return null;
  const payload = dataUrl.slice(comma + 1);
  if (!/;base64$/i.test(dataUrl.slice(0, comma)))
    return decodeURIComponent(payload);
  const binary = atob(payload);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * `CaptureHost` over one hidden native capture session (`capture_session.rs`): closures run in
 * the session's isolated content world, regions are snapshotted from its viewport and assets
 * are fetched natively with the profile's cookies. Opening and closing the session is the
 * caller's business.
 */
export function createWebViewCaptureHost(
  invoke: NativeInvoke,
  sessionId: string,
  normalizeFont: CaptureHost['normalizeFont'],
): CaptureHost {
  let n = 0;
  /** Every state key issued; the capture root, when there is one, is the slot holding an Element. */
  const stateKeys: string[] = [];

  const evaluate = async <A, R>(
    fn: (arg: A) => R,
    arg: A,
  ): Promise<Awaited<R>> => {
    let json: unknown;
    try {
      json = await invoke('capture_session_evaluate', {
        sessionId,
        source: closureSource(fn),
        argJson: JSON.stringify(arg) ?? 'null',
        timeoutMs: EVALUATE_TIMEOUT_MS,
      });
    } catch (cause) {
      if (cause === 'evaluate-timeout')
        throw new CaptureTimeoutError('a page evaluation exceeded its deadline');
      if (cause === 'capture-too-large') throw new CaptureTooLargeError();
      throw cause instanceof Error ? cause : new Error(String(cause));
    }
    if (typeof json !== 'string')
      throw new Error('evaluate-failed:the result is not JSON');
    return JSON.parse(json) as Awaited<R>;
  };

  const readLoadedAsset = async (
    url: string,
    kind: LoadedAssetKind,
  ): Promise<string | null> => {
    try {
      const dataUrl = await invoke('capture_session_fetch', {
        sessionId,
        url,
        kind: NATIVE_KIND[kind],
      });
      return typeof dataUrl === 'string' && dataUrl ? dataUrl : null;
    } catch {
      return null;
    }
  };

  return {
    newStateKey() {
      const key = `__crystalCapture_${Date.now().toString(36)}_${n++}`;
      stateKeys.push(key);
      return key;
    },
    evaluate,
    // Native fetch is bounded by the session's call timeout; this port never rejects.
    readLoadedAsset,
    async readStyleSheets() {
      // The page reads every stylesheet whose CSSOM it may; only the cross-origin protected
      // ones need their bodies fetched for it.
      const hrefs = await evaluate(() => {
        const protectedHrefs: string[] = [];
        for (const sheet of Array.from(document.styleSheets)) {
          if (!sheet.href) continue;
          try {
            void sheet.cssRules;
          } catch {
            protectedHrefs.push(sheet.href);
          }
        }
        return [...new Set(protectedHrefs)];
      }, undefined);
      const sheets: LoadedStyleSheet[] = [];
      let total = 0;
      for (const url of hrefs) {
        const dataUrl = await readLoadedAsset(url, 'Stylesheet');
        const text = dataUrl ? dataUrlText(dataUrl) : null;
        if (text === null) continue;
        total += text.length;
        if (total > DEFAULT_CAPTURE_LIMITS.maxTotalAssetBytes) break;
        sheets.push({ url, text });
      }
      return sheets;
    },
    async captureVisualRegion({ layer, backgroundOnly }) {
      // A background-only region needs the element's foreground hidden; this session never
      // restyles the page, so its pixels would draw the editable text a second time.
      if (backgroundOnly) return null;
      // Layer rects are relative to the capture root (the document for a page capture);
      // native snapshots document CSS px.
      const origin = await evaluate((keys: string[]) => {
        const state = globalThis as unknown as Record<string, unknown>;
        for (const key of keys) {
          const root = state[key];
          if (root instanceof Element && root.isConnected) {
            const box = root.getBoundingClientRect();
            return { x: box.x + scrollX, y: box.y + scrollY };
          }
        }
        return { x: 0, y: 0 };
      }, stateKeys);
      const { x, y, width, height } = layer.rect;
      const dataUrl = await invoke('capture_session_snapshot', {
        sessionId,
        rect: { x: origin.x + x, y: origin.y + y, width, height },
      });
      return typeof dataUrl === 'string' && dataUrl ? dataUrl : null;
    },
    normalizeFont,
    async imageSize(dataUrl, maxPixels) {
      try {
        const bitmap = await createImageBitmap(
          await (await fetch(dataUrl)).blob(),
        );
        const size = { width: bitmap.width, height: bitmap.height };
        bitmap.close();
        return size.width * size.height > maxPixels ? null : size;
      } catch {
        return null;
      }
    },
  };
}
