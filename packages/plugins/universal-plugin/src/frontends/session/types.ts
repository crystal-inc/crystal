/**
 * The neutral SESSION seam (R3). A one-shot `runWithFacade` run is a single sync
 * `selection → hydrate → record → run → commit`. A REAL plugin is long-lived and
 * async: it shows a UI, then reacts to UI messages + scene events over time, each
 * reaction its OWN labeled undo entry. These types are the neutral capability
 * surface a session façade (figma / penpot) closes over — the same seam the future
 * SES / rquickjs sandbox will wrap unchanged.
 *
 * NEUTRAL by construction — no `@repo/*` import. The host (apps/web) injects the
 * concrete ports; R3 ships the R5 ports (`ui` / `storage` / `notify` / `viewport`
 * / `image` / `fonts`) as NEVER-SILENT `Unimplemented` stubs (see
 * `unimplementedRuntimePorts`), so a session runs headless while R4 (ui) and R5
 * (the rest) wire the real adapters in.
 */
import type { EventsHub } from '../runtime/events';
import type { WorkspaceEventsLike } from '../runtime/ports';
import type { SnapshotRichReadBackend } from '../facade/runWithFacade';
import type { DegradeSink } from '../../degrade';

// ── R5 capability port shapes (host-injected; R3 = never-silent stubs) ──

/** How a plugin UI is mounted. Figma passes inline HTML (`srcdoc`); Penpot a URL (`src`). */
export interface PluginUIShowOptions {
  /** `'html'` → inline srcdoc (figma.showUI); `'url'` → src (penpot.ui.open). */
  kind: 'html' | 'url';
  width?: number;
  height?: number;
  visible?: boolean;
  title?: string;
}

/** The long-lived plugin-UI channel (R4 wires the real iframe host; R3 stubs it). */
export interface PluginUI {
  show(source: string, opts: PluginUIShowOptions): void;
  postMessage(payload: unknown): void;
  onMessage(cb: (payload: unknown) => void): void;
  resize(width: number, height: number): void;
  close(): void;
}

/** Per-plugin persistent key/value storage (figma.clientStorage). Penpot has none → Unimplemented. */
export interface PluginClientStorage {
  getAsync(key: string): Promise<unknown>;
  setAsync(key: string, value: unknown): Promise<void>;
  keysAsync(): Promise<string[]>;
  deleteAsync(key: string): Promise<void>;
}

/**
 * An optional action button on a notification (figma's `NotificationOptions.button`).
 * `action` returning `false` keeps the toast open; the host toast honors it. Penpot
 * has no notify concept, so its façade degrades to a BUTTONLESS toast (this field is
 * never populated on the penpot path).
 */
export interface NotifyButton {
  text: string;
  action: () => boolean | void;
}
export interface NotifyOptions {
  /** Auto-dismiss delay in ms (figma's `timeout`; the port renames it `timeoutMs`). */
  timeout?: number;
  error?: boolean;
  button?: NotifyButton;
}
export interface NotifyHandle {
  cancel(): void;
}
export interface PluginNotify {
  show(message: string, opts?: NotifyOptions): NotifyHandle;
}

export interface PluginViewport {
  center: { x: number; y: number };
  zoom: number;
  scrollAndZoomIntoView(ids: readonly string[]): void;
}

export interface PluginImageHandle {
  hash: string;
  /** Resolves the stored bytes, or `null` when the hash is not in the registry. */
  getBytesAsync(): Promise<Uint8Array | null>;
}
export interface PluginImage {
  /**
   * Register bytes → a content-addressed handle. ASYNC (unlike figma's sync
   * `createImage`) because the glaze doc image registry hashes + writes
   * asynchronously — a figma plugin must `await figma.createImage(bytes)`.
   */
  create(bytes: Uint8Array): Promise<PluginImageHandle>;
  /** A lazy handle for a hash; `getBytesAsync()` resolves `null` if absent. */
  getByHash(hash: string): PluginImageHandle | null;
}

export interface PluginFontName {
  family: string;
  style: string;
}
export interface PluginFonts {
  load(font: PluginFontName): Promise<void>;
  list(): Promise<PluginFontName[]>;
  /** Resolve once the host's font subsystem is ready (figma has no equivalent — loadFontAsync IS the wait). */
  awaitReady(): Promise<void>;
}

/**
 * The neutral export formats the SDK can PRODUCE. Deliberately NARROW: a host
 * `PDF` (figma / penpot both offer it) has no neutral member here, so the per-host
 * settings mapper turns a PDF request into a never-silent `Unavailable` rather than
 * inventing a format the glaze export pipeline can't back (v1 gap).
 */
export type NeutralExportFormat = 'png' | 'jpg' | 'svg';

/**
 * The neutral export request — the SHARED axis figma `ExportSettings` and penpot
 * `Export` both reduce onto (format + scale + contentsOnly + quality). `svg`
 * ignores `scale`/`quality`; the raster formats honor `scale` (and `quality` for
 * `jpg`, though neither host exposes it today).
 */
export interface ExportNodeOptions {
  format: NeutralExportFormat;
  /** Raster scale multiplier (png/jpg). Ignored for svg. */
  scale?: number;
  /** Clip to the node box (`true`, the host defaults) vs the subtree's union bounds (`false`). */
  contentsOnly?: boolean;
  /** JPG quality 0..1 (png/svg ignore it). Neither host surfaces it — reserved for the host X2 caller. */
  quality?: number;
}

/**
 * The plugin-facing EXPORT capability (figma `node.exportAsync` / penpot
 * `shape.export`). `svg` resolves to a STRING (X1's serializer); `png`/`jpg`
 * resolve to BYTES (X2's render-core raster). Host-injected: the host builds it
 * with `createExport(port)` over the render-core/serializer bridge (R5-style).
 */
export interface PluginExport {
  exportNode(id: string, opts: ExportNodeOptions): Promise<Uint8Array | string>;
}

/**
 * The neutral capability seam a session façade closes over. `events` is the R2
 * hub; the R5 ports (`ui` / `storage` / `notify` / `viewport` / `image` / `fonts` /
 * `export`) are host-injected. `export` is reached via the NODE (`node.exportAsync`
 * / `shape.export`) — the façade threads it onto every node proxy through the
 * `FacadeContext`, so it isn't a root member of the session global.
 */
export interface PluginRuntime {
  ui: PluginUI;
  storage: PluginClientStorage;
  events: EventsHub;
  fonts: PluginFonts;
  notify: PluginNotify;
  viewport: PluginViewport;
  image: PluginImage;
  export: PluginExport;
  /** End the session now (figma.closePlugin / penpot.closePlugin). */
  closeSession(): void;
}

/**
 * The host backend a long-lived session runs against: the R1 rich reads + commit
 * ({@link RichReadBackend}), the R2 event streams ({@link WorkspaceEventsLike}),
 * and the R5 capability ports the runtime exposes. apps/web's
 * `createPluginBackend(surface)` produces one off a `WorkspaceSurface`.
 */
export interface SessionBackend extends SnapshotRichReadBackend {
  events: WorkspaceEventsLike;
  ui: PluginUI;
  storage: PluginClientStorage;
  notify: PluginNotify;
  viewport: PluginViewport;
  image: PluginImage;
  fonts: PluginFonts;
  export: PluginExport;
}

/** A live plugin session — the runtime seam plus a teardown handle. */
export interface PluginSession {
  runtime: PluginRuntime;
  /** Tear the session down: dispose the events hub + fire the session signal. Idempotent. */
  close(): void;
}

/** Optional session inputs (manifest projection is deferred to its own plan). */
export interface OpenPluginSessionOptions {
  /** An external signal that, when aborted, also tears the session down. */
  signal?: AbortSignal;
  /**
   * A sink for runtime degrade warnings — a lossy-but-continue conversion fires
   * this AFTER the action commit that landed it (`main`, an event handler, or a
   * `commitUndo` boundary). Omit to discard (the default). The same sink shape as
   * the one-shot `createUniversal` path — timing differs, shape does not.
   */
  onDegrade?: DegradeSink;
  /** Receives failures from detached event/UI-message actions. */
  onError?: (error: unknown) => void;
}

/**
 * The runnable plugin unit. Its `main` closes over the session-scoped host global
 * (the figma / penpot session façade) — trusted execution today, sandbox-wrapped
 * later without changing this shape.
 */
export interface PluginModule {
  main(api: unknown): void | Promise<void>;
}
