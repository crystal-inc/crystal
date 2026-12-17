import type { BrowserImage } from '@repo/api-contracts';

export type BrowserCaptureError =
  | 'capture-timeout'
  | 'capture-too-large'
  | 'capture-failed'
  | 'root-not-found'
  | 'limit'
  | 'unavailable'
  | 'busy'
  /** The caller's `signal` ended the capture. */
  | 'cancelled';

export type BrowserCaptureFailure = {
  readonly ok: false;
  readonly error: BrowserCaptureError;
  /** User-facing explanation of the failure. */
  readonly message: string;
};

/** A fresh load of `url`, captured whole or down to the element `rootSelector` matches. */
export interface BrowserCaptureRequest {
  readonly url: string;
  /** The viewport the page is loaded at, in CSS px; the capture covers its full height. */
  readonly viewport: {
    readonly width: number;
    readonly height: number;
    readonly pixelRatio: number;
  };
  /** A CSS selector whose first match is captured; absent captures the whole page. */
  readonly rootSelector?: string;
  /** A diagnostic image of the viewport-visible top, captured before the hidden page closes. */
  readonly screenshot?: { readonly maxHeightPx: number };
  /** Ends the capture early; it then resolves `cancelled` and its hidden page is closed. */
  readonly signal?: AbortSignal;
}

/** A fresh, hidden load of `url`, for a screenshot. */
export interface BrowserPrepareRequest {
  readonly url: string;
  /** The viewport the page is loaded at, in CSS px. */
  readonly viewport: BrowserCaptureRequest['viewport'];
  /** Ends the preparation early; it then resolves `cancelled` and its hidden page is closed. */
  readonly signal?: AbortSignal;
}

export type BrowserCaptureResult =
  | {
      readonly ok: true;
      readonly screenshot?: {
        readonly mediaType: 'image/png' | 'image/jpeg';
        readonly base64: string;
      };
      readonly layerTree: unknown;
      readonly warnings: readonly unknown[];
    }
  | BrowserCaptureFailure;

/** System-registered HTTP(S) applications; IDs are opaque to product code. */
export interface ExternalBrowserApplication {
  readonly id: string;
  readonly name: string;
  readonly icon?: string;
}
export interface ExternalBrowserHost {
  list(url: string): Promise<readonly ExternalBrowserApplication[]>;
  open(url: string, applicationId: string): Promise<void>;
}

export interface BrowserHost {
  /** Present where the OS exposes installed browsers. Opening revalidates the selection. */
  readonly externalBrowsers?: ExternalBrowserHost;
  /** Opens a full HTTP(S) address with the system browser; errors reject. */
  openExternal(url: string): Promise<void>;
  /**
   * Captures a fresh, hidden load of a page. Present when the host
   * can. Never rejects: every failure resolves `ok: false`, and `busy` when the host is
   * already running as many captures as it allows.
   */
  capturePage?(request: BrowserCaptureRequest): Promise<BrowserCaptureResult>;
  /** Loads a hidden viewport and captures pixels without importing the page. */
  captureScreenshot?(
    request: BrowserPrepareRequest,
  ): Promise<
    { readonly ok: true; readonly image: BrowserImage } | BrowserCaptureFailure
  >;
  /**
   * Whether `url`'s host name resolves on this device, asked of the system resolver without
   * contacting the page: `unresolvable` only when the resolver says the name does not exist, so
   * no capture of it can load. Never rejects; anything else, a slow answer included, is
   * `unknown`. Present where the host can ask.
   */
  resolvePageHost?(url: string): Promise<PageHostLookup>;
  /**
   * How many hidden capture sessions — page captures and frame sessions together — the host
   * runs at once; one more answers `busy`. Absent: the host makes no promise beyond one.
   */
  readonly maxCaptureSessions?: number;
  /**
   * A hidden page the product drives itself (code link): loaded with `pageScript` run in the
   * page's own world before its scripts, then queried with self-contained closures. Shares
   * the capture-session budget. Never rejects; `busy` when every session is taken.
   */
  openFrameSession?(
    request: FrameSessionRequest,
  ): Promise<
    | { readonly ok: true; readonly session: FrameSession }
    | BrowserCaptureFailure
  >;
}

export interface FrameSessionRequest {
  readonly url: string;
  readonly viewport: {
    readonly width: number;
    readonly height: number;
    readonly pixelRatio: number;
  };
  /** Runs in the page world at document start: a frozen clock, a literal override table. */
  readonly pageScript?: string;
  readonly signal?: AbortSignal;
}

export interface FrameSession {
  /**
   * Runs a self-contained function expression (`(arg) => …`) in the page's isolated capture
   * world (the DOM is shared, page globals are not) and answers its JSON result.
   */
  evaluate<T>(source: string, arg: unknown, timeoutMs?: number): Promise<T>;
  close(): Promise<void>;
}

/** What a device's resolver says of a page's host name (`BrowserHost.resolvePageHost`). */
export type PageHostLookup = 'resolves' | 'unresolvable' | 'unknown';

/** The shared address policy; native also independently enforces its trust boundary. */
export function normalizeBrowserUrl(value: string): string {
  try {
    const url = new URL(value);
    if (
      /^https?:\/\//i.test(value) &&
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password
    )
      return url.href;
  } catch {
    // Invalid addresses receive the same actionable error on every host.
  }
  throw new Error('Enter a full HTTP or HTTPS address without credentials.');
}
