import type {
  FrameMetricsSnapshot,
  RenderCoreHost,
  SceneRasterizerHostFactoryV1,
} from '@repo/renderer';
import type {
  TraceClockId,
  TraceProbeId,
} from '@repo/renderer/render-core/trace';

export type SaveResult = 'saved' | 'cancelled' | 'failed';

export interface FilePickerFilter {
  readonly label: string;
  /** Lower-case extensions without a leading dot. */
  readonly extensions: readonly string[];
  readonly mediaTypes?: readonly string[];
}

export interface PickFilesRequest {
  readonly selection: 'single' | 'multiple';
  readonly filters?: readonly FilePickerFilter[];
}

export interface PickedFile {
  readonly name: string;
  readonly size?: number;
  readonly mediaType?: string;
  /** Native-only reference for features that hand a local path to another process. */
  readonly localReference?: LocalFileReference;
  /** Materializes file bytes only when the consumer is ready to process them. */
  toFile(): Promise<File>;
}

export type PickFilesResult =
  | {
      readonly status: 'selected';
      readonly files: readonly [PickedFile, ...PickedFile[]];
    }
  | { readonly status: 'cancelled' }
  | {
      readonly status: 'failed';
      readonly code: 'unavailable' | 'busy' | 'system';
      readonly retryable: boolean;
    };

export interface LocalFileReference {
  readonly path: string;
  readonly name: string;
  readonly previewUrl?: string;
}

interface LocalFileDragPosition {
  readonly x: number;
  readonly y: number;
}

export type LocalFileDragEvent =
  | {
      readonly type: 'enter' | 'over';
      readonly position: LocalFileDragPosition;
    }
  | {
      readonly type: 'drop';
      readonly position: LocalFileDragPosition;
      readonly files: readonly LocalFileReference[];
    }
  | { readonly type: 'leave' };

export interface NavigationHost {
  currentPath(): string;
  push(path: string): void;
  /** Step one entry back in the host's history stack. */
  back(): void;
  /** Step one entry forward in the host's history stack. */
  forward(): void;
  subscribe(listener: () => void): () => void;
}

export interface FileHost {
  save(
    data: Blob | Uint8Array | string,
    filename: string,
    mimeType: string,
  ): Promise<SaveResult>;
  pickFiles(request: PickFilesRequest): Promise<PickFilesResult>;
  readonly exposesLocalFileReferences?: true;
  subscribeLocalFileDrag?(
    listener: (event: LocalFileDragEvent) => void,
  ): Promise<() => void>;
}

export type ToolbarGlassRole = 'bar' | 'selection' | 'auxiliary' | 'tabBlur';

export interface ToolbarGlassRect {
  role: ToolbarGlassRole;
  x: number;
  y: number;
  width: number;
  height: number;
  cornerRadius: number;
}

export type ToolbarGlassMode = 'liquid' | 'vibrancy' | 'unavailable';

export interface ToolbarGlassHost {
  sync(
    rects: readonly ToolbarGlassRect[],
    viewportHeight: number,
  ): Promise<ToolbarGlassMode>;
  clear(): Promise<void>;
}

export interface ProfileRecordingStart {
  startedAtUnixMs: number;
  platform: string;
  build: string;
  /** Facts owned by WebContent. Native hosts add their own facts before persistence. */
  qualification?: ProfileRecordingQualification;
  /** Present only for the causal development trace session. */
  version?: 2;
}

export type ProfileQualificationCapabilityState =
  | 'supported'
  | 'unsupported'
  | 'unknown';

export interface ProfileProbeQualificationFact {
  readonly probeId: TraceProbeId;
  readonly state: ProfileQualificationCapabilityState;
  readonly trusted: boolean;
}

export interface ProfileClockQualificationFact {
  readonly clockId: TraceClockId;
  readonly state: ProfileQualificationCapabilityState;
  readonly trusted: boolean;
  readonly synchronized: boolean;
}

export interface ProfileRecordingQualification {
  readonly buildMode: 'development' | 'production' | 'test' | 'unknown';
  readonly buildIdentity: string;
  readonly gitIdentity: string;
  readonly viewport: {
    readonly deviceWidth: number | 'unknown';
    readonly deviceHeight: number | 'unknown';
    readonly devicePixelRatio: number | 'unknown';
    readonly observedRefreshIntervalMs: number | 'unknown';
  };
  readonly profilerMode: 'light' | 'deep';
  readonly enabledProbes: readonly TraceProbeId[];
  readonly probes: readonly ProfileProbeQualificationFact[];
  readonly clocks: readonly ProfileClockQualificationFact[];
}

export interface ProfileRecordingStop {
  finishedAtUnixMs: number;
  seq: number;
  reactCommitCount: number;
  renderFrameCount: number;
  droppedCount: number;
}

export interface ProfileRecordingSession {
  sessionId: string;
  path: string;
}

export type ProfileRecordingTerminalErrorCode =
  | 'stale-session'
  | 'no-active-session';

/** A native session ownership failure that cannot succeed through retry. */
export class ProfileRecordingTerminalError extends Error {
  readonly code: ProfileRecordingTerminalErrorCode;
  readonly terminal = true;

  constructor(code: ProfileRecordingTerminalErrorCode, message: string) {
    super(message);
    this.name = 'ProfileRecordingTerminalError';
    this.code = code;
  }
}

export function isProfileRecordingTerminalError(
  error: unknown,
): error is ProfileRecordingTerminalError {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as {
    code?: unknown;
    terminal?: unknown;
  };
  return (
    candidate.terminal === true &&
    (candidate.code === 'stale-session' ||
      candidate.code === 'no-active-session')
  );
}

export interface ProfileRecordingHost {
  begin(start: ProfileRecordingStart): Promise<ProfileRecordingSession>;
  append(sessionId: string, ndjson: string): Promise<void>;
  finish(sessionId: string, stop: ProfileRecordingStop): Promise<string>;
  startTrace?(
    sessionId: string,
    context: ProfileTraceSessionContext,
  ): Promise<void>;
  heartbeat?(
    sessionId: string,
    heartbeat: ProfileTraceHeartbeat,
  ): Promise<void>;
  stopTrace?(sessionId: string): Promise<void>;
}

/** Development-only timing for one command crossing the native IPC queue. */
export interface NativeInvokeTimingSample {
  readonly command: string;
  readonly invocationSeq: number;
  readonly phase: 'dispatch' | 'fulfilled' | 'rejected' | 'closed';
  readonly queueWaitMs: number;
  readonly survivorWaitMs: number;
  readonly serviceMs?: number;
  readonly totalMs: number;
  readonly backlogAtEnqueue: number;
  readonly pendingAtDispatch: number;
  readonly coalescedTotal: number;
}

export interface PerformanceDiagnosticsHost {
  subscribeNativeInvokeTiming(
    listener: (sample: NativeInvokeTimingSample) => void,
  ): () => void;
}

export interface ProfileTraceSessionContext {
  advertisedHeartbeatIntervalMs: number;
}

export interface ProfileTraceRef {
  producerId: number;
  producerSeq: number;
}

export interface ProfileTraceHeartbeat {
  heartbeatSeq: number;
  monotonicMs: number;
  lastTsRef?: ProfileTraceRef;
  sceneRevision?: number;
  viewportRevision?: number;
  inputSeq?: number;
  gestureSeq?: number;
  scenarioStepSeq?: number;
}
export interface NativeRenderCoreHost extends RenderCoreHost {
  /**
   * Show or hide the native canvas layer — lifecycle, not geometry.
   *
   * The OS keeps the layer sized, so the product never reports a rect: that would
   * tie the layer to a measurement only the webview can take, and its layout
   * trails a live window resize.
   */
  setCanvasActive(active: boolean): void;
  teardown(): void;
  /**
   * Resolves when this host's own asynchronous preparation is complete, or
   * rejects when it cannot be. The mount awaits it before starting the engine.
   *
   * The web path has always had this shape — `load()` returns a promise and
   * nothing is projected until it resolves — while the native host constructs
   * synchronously and had nothing to wait for. It does now: it holds an
   * in-webview render-core for text measurement, and Scene Geometry writes NO
   * text box while there is no measurement authority. Starting the engine first
   * would leave a text node created in that window at the size it was seeded
   * with, which for a click-created node is `0 × 0`.
   *
   * A METHOD rather than a promise property, so a host whose preparation can
   * fail only mints a rejectable promise once someone actually asks — a host
   * constructed and discarded (a test double) never turns a failed preparation
   * into an unhandled rejection.
   *
   * Optional, so a host with nothing to prepare (and every existing test
   * double) needs no change.
   */
  whenReady?(): Promise<void>;
}

export interface WebRenderCoreLoadCallbacksV1 {
  onContextLost?: () => void;
  onContextRestored?: (reinitOk: boolean) => void;
}

export interface WebRenderCoreHostV1 extends RenderCoreHost {
  readFrameMetrics(): FrameMetricsSnapshot;
  samplePixel(
    x: number,
    y: number,
  ): Awaited<ReturnType<RenderCoreHost['samplePixel']>>;
}

export type RendererHost =
  | {
      kind: 'wasm';
      load(
        canvas: HTMLCanvasElement,
        callbacks?: WebRenderCoreLoadCallbacksV1,
      ): Promise<WebRenderCoreHostV1>;
    }
  | {
      kind: 'native';
      createHost(options: {
        onReady(): void;
        onHostDead(reason: string): void;
      }): NativeRenderCoreHost;
    };

export interface ClientHost {
  navigation: NavigationHost;
  files: FileHost;
  renderer: RendererHost;
  detachedRenderer: SceneRasterizerHostFactoryV1;
  configureViewport(document: Document): () => void;
  /** Present only when the shell can place native glass below the webview. */
  toolbarGlass?: ToolbarGlassHost;
  /** Present only when the shell can persist development profile recordings. */
  profileRecording?: ProfileRecordingHost;
  /** Present only in development hosts that expose native IPC timings. */
  performanceDiagnostics?: PerformanceDiagnosticsHost;
}
