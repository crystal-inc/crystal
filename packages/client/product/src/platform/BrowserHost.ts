import type {
  BrowserImage,
  BrowserImportView,
  BrowserScreenshotOptions,
} from '@repo/api-contracts';
import type { PickedElement } from '@repo/web-capture/bridge/protocol';

export type { BrowserImage };

export interface BrowserHtmlDocument {
  readonly html: string;
  readonly title: string;
}

/** Observed engine state, including provisional URLs. Entry text belongs to the product. */
export interface BrowserState {
  readonly url: string | null;
  readonly title: string;
  /** Present for an app-generated document with no navigable web address. */
  readonly previewTitle?: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly error: string | null;
  /** Failed navigation target, separate from the current engine address. */
  readonly errorUrl: string | null;
  readonly notice: string | null;
  readonly focused: boolean;
  readonly profilePersistent: boolean;
  /** Changes whenever the guest commits a navigation to a new document. */
  readonly documentId: number;
  /** Whether the element picker is running in the current document. */
  readonly picking: boolean;
  /** The element picked in the current document; reset when `documentId` changes. */
  readonly selection: PickedElement | null;
}

export type BrowserCaptureError =
  | 'capture-timeout'
  | 'capture-too-large'
  | 'capture-failed'
  | 'root-not-found'
  | 'limit'
  | 'unavailable'
  | 'busy'
  /** The caller's `signal` ended the capture. */
  | 'cancelled'
  /** A prepared page is no longer open (closed, or its session expired); load it afresh. */
  | 'expired';

export type BrowserCaptureFailure = {
  readonly ok: false;
  readonly error: BrowserCaptureError;
  /** User-facing explanation of the failure. */
  readonly message: string;
};

/** A fresh load of `url`, captured whole or down to the element at `rootPath`. */
export interface BrowserCaptureRequest {
  readonly url: string;
  /** The viewport the page is loaded at, in CSS px; the capture covers its full height. */
  readonly viewport: {
    readonly width: number;
    readonly height: number;
    readonly pixelRatio: number;
  };
  /** The picker's structural path; absent (with no `rootSelector`) captures the whole page. */
  readonly rootPath?: string;
  /** A CSS selector whose first match is captured, instead of `rootPath`. */
  readonly rootSelector?: string;
  /**
   * The picked element's tag, as the picker reported it. An element at `rootPath` of another
   * tag means the page changed shape since the pick, and is refused rather than captured.
   */
  readonly rootTag?: string;
  /** A diagnostic image of the viewport-visible top, captured before the hidden page closes. */
  readonly screenshot?: { readonly maxHeightPx: number };
  /** Ends the capture early; it then resolves `cancelled` and its hidden page is closed. */
  readonly signal?: AbortSignal;
}

/** A fresh, hidden load of `url`, to be prepared once and captured element by element. */
export interface BrowserPrepareRequest {
  readonly url: string;
  /** The viewport the page is loaded at, in CSS px. */
  readonly viewport: BrowserCaptureRequest['viewport'];
  /** Ends the preparation early; it then resolves `cancelled` and its hidden page is closed. */
  readonly signal?: AbortSignal;
}

/**
 * A hidden load of a page, prepared once (fonts, images, lazy content, settled animations), from
 * which elements are captured as often as asked. It holds one of the host's capture sessions
 * until `close`, kept open meanwhile; each element is what a fresh element capture of the same
 * load would answer.
 */
export interface PreparedBrowserCapture {
  /**
   * One element of the prepared page, found as a fresh capture finds it (`rootPath`, `rootTag`).
   * Never rejects; `expired` once the prepared page is gone, after which every call says so.
   * Calls run one at a time.
   */
  captureRoot(
    root: { readonly path: string; readonly tag?: string },
    options?: { readonly signal?: AbortSignal },
  ): Promise<BrowserCaptureResult>;
  /** Releases the hidden page and its session. Idempotent. */
  close(): Promise<void>;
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
  /** Reproduce an overlay's inner edge above its own live native guest. */
  readonly border?: {
    readonly width: number;
    readonly color: readonly [number, number, number, number];
  };
  /** Native composition keeps these shadows above the live guest, outside the cutout. */
  readonly shadows?: readonly {
    readonly blur: number;
    readonly color: readonly [number, number, number, number];
  }[];
}

/** Content bounds in the main webview's CSS pixels, below browser controls. */
export interface BrowserViewRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /**
   * Rounds the guest's BOTTOM corners so it sits flush in the rounded pane
   * holding it; the top edge meets the browser controls and stays square. A
   * native guest draws above the DOM, so nothing in the page can clip it.
   */
  readonly bottomCornerRadius?: number;
  /** Keeps the guest's CSS viewport at its logical size in a scaled pane. */
  readonly contentScale?: number;
}

/** What the picker's in-page action pill asks the editor to do with the selection. */
export type BrowserPickerAction = 'insert' | 'copy';

export interface BrowserSession {
  /** Rejects if native creation fails; the snapshot also reports the error. */
  readonly readiness: Promise<void>;
  /** The same immutable snapshot is returned until observable state changes. */
  getSnapshot(): BrowserState;
  subscribe(listener: () => void): () => void;
  /** Commands report failures in the snapshot and resolve after settlement. */
  navigate(url: string): Promise<void>;
  /** Captures this exact live document and restores the user viewport before settling. */
  screenshot?(
    options?: BrowserScreenshotOptions,
    signal?: AbortSignal,
  ): Promise<BrowserImage>;
  back(): Promise<void>;
  forward(): Promise<void>;
  reload(): Promise<void>;
  stop(): Promise<void>;
  focus(): Promise<void>;
  /** Hidden sessions keep their page; hiding is not closing. */
  updateView(
    rect: BrowserViewRect,
    visible: boolean,
    occlusions?: readonly BrowserViewOcclusion[],
  ): Promise<void>;
  /**
   * Terminal and idempotent, including while native creation is pending.
   * Resolves only after guest closure is confirmed; rejects and reports failures
   * in the snapshot. Calling again after rejection retries native closure.
   */
  close(): Promise<void>;
  /** Present when the host can pick elements; failures land in the snapshot. */
  setPicking?(on: boolean): Promise<void>;
  clearSelection?(): Promise<void>;
  /** What the picker would pick at viewport CSS px `(x, y)` of the current document, or `null`. */
  elementAt?(x: number, y: number): Promise<PickedElement | null>;
  /**
   * Insert or Copy pressed on the picker's pill inside the page, for the
   * current document only. Present when the host draws that pill. On Copy the
   * host has already cleared the system clipboard: the press happened in the
   * guest, so the editor document holds no user activation to do it with.
   */
  onAction?(listener: (action: BrowserPickerAction) => void): () => void;
  /**
   * The editor is working on a capture (through the insert or copy that
   * follows it): the pill shows a spinner and refuses Insert/Copy, and the
   * host ignores a press that still arrives. Present with `onAction`.
   */
  setPickerBusy?(busy: boolean): Promise<void>;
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
  create(options: {
    /** Unique identity for this session lifetime, not a reusable tab identity. */
    readonly id: string;
    readonly initialUrl?: string | null;
    /** Mutually exclusive with initialUrl. Rendered in the isolated guest without app IPC. */
    readonly initialHtml?: BrowserHtmlDocument;
    readonly onOpenUrl?: (url: string) => void;
    /** Native address shortcut received while the guest has keyboard focus. */
    readonly onFocusAddress?: () => void;
    /** Trusted application shortcut from the native guest first responder. */
    readonly onNewTab?: () => void;
    /** ⌘W from the guest: close the editor's tab, never the window. */
    readonly onCloseTab?: () => void;
    readonly onSelectTab?: (number: number) => void;
    readonly onCommandModifier?: (pressed: boolean) => void;
  }): BrowserSession;
  /**
   * Captures a fresh, hidden load of a page — never the visible session. Present when the host
   * can. Never rejects: every failure resolves `ok: false`, and `busy` when the host is
   * already running as many captures as it allows.
   */
  capturePage?(request: BrowserCaptureRequest): Promise<BrowserCaptureResult>;
  /** Reproduces and captures a verified view in one isolated local preview session. */
  captureImportView?(
    view: BrowserImportView,
    signal?: AbortSignal,
  ): Promise<BrowserCaptureResult>;
  /** Loads a hidden viewport and captures pixels without importing the page. */
  captureScreenshot?(
    request: BrowserPrepareRequest,
  ): Promise<
    { readonly ok: true; readonly image: BrowserImage } | BrowserCaptureFailure
  >;
  /**
   * Opens and prepares a fresh, hidden load of a page for element captures. Present with
   * `capturePage`, where the host can keep a prepared page. Never rejects.
   */
  prepareCapture?(
    request: BrowserPrepareRequest,
  ): Promise<
    | { readonly ok: true; readonly prepared: PreparedBrowserCapture }
    | BrowserCaptureFailure
  >;
  /**
   * Whether `url`'s host name resolves on this device, asked of the system resolver without
   * contacting the page: `unresolvable` only when the resolver says the name does not exist, so
   * no capture of it can load. Never rejects; anything else, a slow answer included, is
   * `unknown`. Present where the host can ask.
   */
  resolvePageHost?(url: string): Promise<PageHostLookup>;
  /**
   * How many hidden capture sessions — page captures and prepared pages together — the host
   * runs at once; one more answers `busy`. Absent: the host makes no promise beyond one.
   */
  readonly maxCaptureSessions?: number;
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
