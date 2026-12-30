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

/** Observed engine state, including provisional URLs. Entry text belongs to the product. */
export interface BrowserState {
  readonly url: string | null;
  readonly title: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly error: string | null;
  /** Failed navigation target, separate from the current engine address. */
  readonly errorUrl: string | null;
  readonly notice: string | null;
  readonly focused: boolean;
  readonly profilePersistent: boolean;
}

/** Shared overlay composition: panels reveal trusted chrome; backdrops keep
 * the live guest painted, tint it, and route pointer input to the modal. */
export interface BrowserViewOcclusion {
  readonly kind?: 'cutout' | 'backdrop';
  readonly interactive?: boolean;
  readonly color?: readonly [number, number, number, number];
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly radius: number;
}

/** Content bounds in the main webview's CSS pixels, below browser controls. */
export interface BrowserViewRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Where the page lies, and how far the container's own corners cut into it. */
export interface BrowserViewFrame extends BrowserViewRect {
  /** Radii of the page's bottom corners, left then right; square when absent. */
  readonly bottomCorners?: readonly [number, number];
}

/** One live page, kept by the host until it is closed. */
export interface BrowserSession {
  /** Rejects if native creation fails; the snapshot also reports the error. */
  readonly readiness: Promise<void>;
  /** The same immutable snapshot is returned until observable state changes. */
  getSnapshot(): BrowserState;
  subscribe(listener: () => void): () => void;
  /** Commands report failures in the snapshot and resolve after settlement. */
  navigate(url: string): Promise<void>;
  back(): Promise<void>;
  forward(): Promise<void>;
  reload(): Promise<void>;
  stop(): Promise<void>;
  focus(): Promise<void>;
  /** Hidden sessions keep their page; hiding is not closing. */
  updateView(
    frame: BrowserViewFrame,
    visible: boolean,
    occlusions?: readonly BrowserViewOcclusion[],
  ): Promise<void>;
  /**
   * Terminal and idempotent, including while native creation is pending.
   * Resolves only after guest closure is confirmed; rejects and reports failures
   * in the snapshot. Calling again after rejection retries native closure.
   */
  close(): Promise<void>;
}

export interface BrowserSessionOptions {
  /** Unique identity for this session lifetime, not a reusable tab identity. */
  readonly id: string;
  /** A page asked for a new window. */
  readonly onOpenUrl?: (url: string) => void;
  /** Shortcuts pressed while the page has the keyboard, handed back to the editor. */
  readonly onFocusAddress?: () => void;
  readonly onNewTab?: () => void;
  /** Closes the editor's tab, never the window. */
  readonly onCloseTab?: () => void;
}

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
  /** Local privacy check before sending an address to the capture service. */
  checkServerCaptureOrigin?(
    origin: string,
  ): Promise<'public' | 'private' | 'unknown'>;
  /** Opens a live page inside the app. Present when the host can embed one. */
  createSession?(options: BrowserSessionOptions): BrowserSession;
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
  /**
   * Runs in the page world at document start: a frozen clock, a literal override table. Only
   * documents of this machine (a loopback host, any port) get it, wherever the page redirects.
   */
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
