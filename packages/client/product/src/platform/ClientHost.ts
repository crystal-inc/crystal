import type {
  McpHostBinding,
  LocalMcpHostScope,
  LocalMcpHostAuthorization,
} from '@repo/api-contracts/mcp-host/authority';
import type {
  McpClientConfiguration,
  McpClientInspection,
  McpSetupChoice,
  McpSetupClient,
  McpSetupState,
  ObservedMcpClient,
} from '@repo/api-contracts/mcp-host/client-setup';
import type { LocalLibraryIdentityStore } from './localLibraryIdentity';
import type { LocalLibraryHost } from './localLibrary';
export type { LocalLibraryHost, LocalLibraryHandle } from './localLibrary';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import type { UsedFontUsage } from '@repo/engine/nodes';
import type { SceneFonts } from '../features/detached-render/scene/sceneFonts';
import type { BrowserHost } from './BrowserHost';
import type {
  FrameMetricsSnapshot,
  RenderCoreHost,
  SceneRasterizerHostFactoryV1,
} from '@repo/renderer';
import type {
  TraceClockId,
  TraceProbeId,
} from '@repo/renderer/render-core/trace';
import type { RGBA } from '@repo/paint';
import type {
  LocalAgentDocumentCommit,
  LocalAgentEditorRequest,
  LocalAgentEditorWorkObserver,
  LocalAgentEditorResult,
  LocalAgentGeometryResult,
} from '@repo/api-contracts/local-ai/helper';
import type {
  ProductAnalyticsEvent,
  AcpAgentId,
  AgentCatalog,
  AgentConnectionResult,
  AgentModelDiscovery,
  ManagedProvider,
  ProviderConnectionRequest,
  ProviderConnectionResult,
  LocalAiAssignment,
  LocalAiAssignmentFence,
  LocalAiAssignmentStatus,
  LocalAiPublication,
  UserMcpServerStatusList,
  UserMcpPreferences,
} from '@repo/api-contracts';

export type { ManagedProvider } from '@repo/api-contracts';

export type ProviderPreparationProgress =
  | { phase: 'installing' }
  | { phase: 'downloading'; receivedBytes: number; totalBytes: number }
  | { phase: 'verifying' }
  | { phase: 'ready' };

/** A startup preparation step the user can unblock. Unknown kinds are ignored. */
export interface LocalAiSetupIssue {
  component: 'node' | 'codex' | 'claude';
  kind: 'insufficient-space' | (string & {});
  /** Bytes to free before the step fits; `0` when the platform could not measure it. */
  shortfallBytes: number;
}

/** Every setup issue, and the space to free for all those short of it together. */
export interface LocalAiSetupState {
  issues: readonly LocalAiSetupIssue[];
  /** `0` when no step lacks space, or the platform could not measure it. */
  spaceShortfallBytes: number;
  /** How far the user's retry has got (0–100), while it runs; `null` otherwise. */
  installingPercent: number | null;
}

export interface LocalAiHost {
  /** Platform file access; web must transfer selected Files rather than expose native paths. */
  localFile?(request: import('@repo/api-contracts').LocalFileRequest): Promise<
    | (import('@repo/api-contracts').AgentLocalFile & {
        /** Directories are path context and have no preview. */
        previewUrl?: string;
        /** Desktop association lookup; absent on platforms without native file opening. */
        canOpenExternally?: boolean;
        posterUrl?: string;
      })
    | null
  >;
  registerCodeProjectWorkspace?(
    workspaceId: string,
    principalId: string,
    open: (
      project: import('@repo/api-contracts').CodeProject,
      signal: AbortSignal,
    ) => void | Promise<void>,
  ): () => void;
  registerBrowserWorkspace?(
    workspaceId: string,
    principalId: string,
    execute: import('@repo/api-contracts').BrowserExecute,
  ): () => void;
  executeBrowserWorkspace?(
    workspaceId: string,
    principalId: string,
    /** As received: older requests are admitted by the host. */
    input: import('@repo/api-contracts').BrowserWireInput,
    operationId: string,
    signal?: AbortSignal,
  ): Promise<import('@repo/api-contracts').BrowserExecution>;
  openCodeProjectPreview?(
    workspaceId: string,
    principalId: string,
    project: import('@repo/api-contracts').CodeProject,
    signal?: AbortSignal,
  ): Promise<void>;
  codeProject?(
    workspaceId: string,
    input: import('@repo/api-contracts').CodeProjectLocalInput,
    operationId: string,
    signal?: AbortSignal,
  ): Promise<import('@repo/api-contracts').CodeProjectResult>;
  /** Verified provider installations are ready; refresh account/model readiness. */
  onProviderToolsReady?(listener: () => void): Promise<() => void>;
  /** The current setup issues at once, then every change; resolves to the unsubscribe. */
  onSetupIssues?(
    listener: (state: LocalAiSetupState) => void,
  ): Promise<() => void>;
  /**
   * Try every step with an issue again, as a user request. Resolves to the state once the attempt
   * ends (an attempt that fails the same way emits no change), or `null` when it could not run.
   */
  retrySetup?(): Promise<LocalAiSetupState | null>;
  /**
   * Setup might succeed now: the window gained focus (throttled) or the network came back (at
   * once). The platform skips it when nothing is missing; fire-and-forget.
   */
  resumeSetup?(cause: 'focus' | 'online'): void;

  connectProvider?(
    provider: ManagedProvider,
    request: Extract<ProviderConnectionRequest, { action: 'start' }>,
    signal: AbortSignal,
    /** Called only after the platform successfully opens the sign-in browser. */
    onBrowserOpened?: () => void,
  ): Promise<ProviderConnectionResult>;

  /**
   * Signs an ACP agent in again. Without a method the agent is checked now (the user may have
   * signed in in a terminal); with one of its `agent`-type methods that sign-in runs, polled until
   * it settles. Abort cancels it. With a method and an `apiKey` the key signs the agent in through
   * its API-key method (a `signInMethods` entry of kind `api-key`) and the answer comes at once.
   * The key goes to the local helper only.
   */
  connectAgent?(
    agentId: AcpAgentId,
    methodId: string | undefined,
    signal: AbortSignal,
    apiKey?: string,
  ): Promise<AgentConnectionResult>;

  prepareProvider?(
    provider: ManagedProvider,
    onProgress: (progress: ProviderPreparationProgress) => void,
  ): Promise<void>;
  /**
   * Makes an ACP registry agent runnable on this Mac: the user's own install when it qualifies, otherwise
   * Crystal's per-version copy. Local only.
   */
  prepareAgent?(
    agentId: `acp:${string}`,
    onProgress: (progress: ProviderPreparationProgress) => void,
  ): Promise<void>;
  bindPrincipal(principalId: string | null): Promise<void>;
  deviceId(): Promise<string>;
  publicKey(): Promise<string>;
  signDeviceChallenge(bytes: string): Promise<string>;
  discover(
    signal?: AbortSignal,
    provider?: ManagedProvider,
  ): Promise<AgentModelDiscovery>;
  /**
   * Device-local catalog of native CLIs and ACP registry agents this Mac can run.
   */
  agentCatalog?(signal?: AbortSignal): Promise<AgentCatalog>;
  userMcpServers?(
    signal?: AbortSignal,
    refresh?: boolean,
    refreshId?: string,
  ): Promise<UserMcpServerStatusList>;
  userMcpPreferences?(change?: {
    serverId: string;
    enabled: boolean;
  }): Promise<UserMcpPreferences>;
  connectUserMcp?(
    serverId: string,
    signal: AbortSignal,
  ): Promise<'connected' | 'failed' | 'cancelled'>;
  execute(
    assignment: LocalAiAssignment,
    signal: AbortSignal,
  ): AsyncIterable<LocalAiPublication>;
  acknowledge(fence: LocalAiAssignmentFence, sequence: number): Promise<void>;
  status(
    fence: LocalAiAssignmentFence,
  ): Promise<LocalAiAssignmentStatus | null>;
  dispose(): Promise<void>;
}

export type SaveResult = 'saved' | 'cancelled' | 'failed';

export interface FilePickerFilter {
  readonly label: string;
  /** Lower-case extensions without a leading dot. */
  readonly extensions: readonly string[];
  readonly mediaTypes?: readonly string[];
}

export interface PickFilesRequest {
  readonly kind?: 'file' | 'directory' | 'file-or-directory';
  readonly selection: 'single' | 'multiple';
  readonly filters?: readonly FilePickerFilter[];
}

export interface PickedFile {
  readonly kind?: 'file' | 'directory';
  readonly name: string;
  readonly size?: number;
  readonly mediaType?: string;
  /** Native-only reference for features that hand a local path to another process. */
  readonly localReference?: LocalFileReference;
  /** Materializes file bytes on demand. Directory context rejects byte access. */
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
      /** Claim the drop before reading its filesystem metadata. */
      readonly pickFiles: () => Promise<readonly PickedFile[]>;
    }
  | { readonly type: 'leave' };

export interface NavigationHost {
  currentPath(): string;
  /**
   * The current address's raw query string, leading `?` included, or empty. A mailed auth link
   * lands with its token here, so the router has to read it from the host rather than assume a
   * path is the whole address.
   */
  currentQuery(): string;
  currentHash(): string;
  /** Replace the current entry, including removal of mailed credentials before network starts. */
  replace(path: string): void;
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
  readClipboardFiles?(): Promise<readonly PickedFile[]>;
  readonly exposesLocalFileReferences?: true;
  subscribeLocalFileDrag?(
    listener: (event: LocalFileDragEvent) => void,
  ): Promise<() => void>;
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
  'supported' | 'unsupported' | 'unknown';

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
  'stale-session' | 'no-active-session';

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
  readonly outputId?: string;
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

export interface NativeQueueAdmission {
  readonly command: string;
  /** All outstanding ordered commands, including the active one. */
  readonly depth: number;
  readonly replaced: boolean;
  readonly hasCamera: boolean;
  readonly replacedCamera: boolean;
}

export interface PerformanceDiagnosticsHost {
  /** Milliseconds on the clock used by the native drawable's display timestamp. */
  sampleDisplayClock?(): Promise<number>;
  /** Main canvas only. Delivers counts even while the active request is stalled. */
  subscribeNativeQueueAdmission?(
    listener: (sample: NativeQueueAdmission) => void,
  ): () => void;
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
  /** Physical output identity for this renderer lifetime, separate from its view descriptor. */
  readonly outputId?: string;
  /**
   * Show or hide the native canvas layer: lifecycle, not geometry.
   *
   * Visibility is independent of pane geometry, which setCanvasRect publishes.
   * The OS keeps a full-window surface sized during live window resizing.
   */
  setCanvasActive(active: boolean): void;
  /** Pane geometry in webview CSS pixels; absent keeps the transitional full-window host. */
  setCanvasRect?(rect: {
    x: number;
    y: number;
    width: number;
    height: number;
    dpr: number;
    viewportHeight: number;
    viewportWidth: number;
    /** Keep the previous native frame stationary while its opening resizes. */
    contentAnchor?: 'left' | 'right';
    /** Visible opening in webview CSS pixels, independent of backing size. */
    clip?: { x: number; y: number; width: number; height: number };
  }): void;
  teardown(): void;
  /**
   * Resolves when this host's own asynchronous preparation is complete, or
   * rejects when it cannot be. The mount awaits it before starting the engine.
   *
   * The web path has always had this shape (`load()` returns a promise and
   * nothing is projected until it resolves) while the native host constructs
   * synchronously and had nothing to wait for. It does now: it holds an
   * in-webview render-core for text measurement, and Scene Geometry writes NO
   * text box while there is no measurement authority. Starting the engine first
   * would leave a text node created in that window at the size it was seeded
   * with, which for a click-created node is `0 × 0`.
   *
   * A METHOD rather than a promise property, so a host whose preparation can
   * fail only mints a rejectable promise once someone actually asks: a host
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
      /** Compile shared code only. The canvas owns its heap and readiness. */
      prepareTextMeasurement?(): Promise<void>;
      createHost(options: {
        outputId?: string;
        onReady(): void;
        onHostDead(reason: string): void;
      }): NativeRenderCoreHost;
      restoreCursorAfterShortcut?(): void;
      setCanvasCursor?(cursor: string): void;
    };

/**
 * How this host carries the signed-in session to the server.
 *
 * `cookie`, the HttpOnly cookie pair plus the CSRF proof: the browser attaches the cookie on its
 * own, which is exactly why every request also has to prove it was made on purpose.
 *
 * `bearer`: a host whose document the server does not hand cookies to (a packaged shell served
 * from its own scheme). The access token is attached deliberately and lives only in memory; the
 * refresh token is kept by the HOST, in storage the webview's script cannot enumerate (the macOS
 * Keychain), because the webview's own storage (`localStorage`, `sessionStorage`, IndexedDB) is
 * readable by any script that ever runs in the page. The host decides which carrier applies; the
 * product never infers it from the platform.
 */
export type SessionCarrier =
  | Readonly<{ kind: 'cookie' }>
  | Readonly<{
      kind: 'bearer';
      /** Restricted native transport when the webview cannot present an app-scheme origin. */
      fetchProduct?: typeof fetch;
      openRealtimeSocket?(url: string, protocols: string[]): WebSocket;
      fetchAuth?(
        input: RequestInfo | URL,
        init?: RequestInit,
      ): Promise<Response>;
      loadRefreshToken(): Promise<string | null>;
      /** Replaces whatever token was kept before: only the newest one is ever valid. */
      saveRefreshToken(token: string): Promise<void>;
      /** Atomic across all host owners, including separate native processes. */
      compareExchangeRefreshToken(
        expected: string | null,
        replacement: string | null,
      ): Promise<boolean>;
      clearRefreshToken(): Promise<void>;
      /**
       * Runs a provider sign-in outside the app: opens `startUrl` in the system browser (where
       * the user's own password manager and passkeys work and the app never sees the provider
       * credential) and resolves with the one-time code the server hands back through the
       * app's deep link. `null` when no code came back: the attempt was aborted through `signal`
       * or superseded by a newer one. The code is useless on its own; only the PKCE verifier
       * the product kept can redeem it.
       */
      openProviderSignIn(
        startUrl: string,
        signal: AbortSignal,
      ): Promise<Readonly<{ code: string }> | null>;
    }>;

export interface ColorSamplerHost {
  /**
   * Samples an onscreen color in sRGB (components 0..1). User cancellation or
   * abort returns null. Aborting discards the result; a system interface with
   * no dismiss API may remain open until the user selects a color or cancels.
   */
  sample(signal?: AbortSignal): Promise<RGBA | null>;
}

/** An agent write into an open document, or word that one was lost and the document must be re-sent. */
export type LocalAgentUpdate =
  | { kind: 'legacy-history-retained'; documentId: string; libraryId?: string }
  | {
      kind: 'update';
      documentId: string;
      libraryId?: string;
      update: Uint8Array;
      commit?: LocalAgentDocumentCommit;
    }
  | { kind: 'resync'; documentId: string; libraryId?: string };

/**
 * The on-device design agent behind the local helper: its RPC contract and the editor's
 * document replicas it writes into. Bind a principal before first use. Binding the principal
 * already bound is a no-op that keeps its session (agent, replicas, running turns); binding
 * another principal ends the previous one's session.
 *
 * Agent writes are never lost silently: a listener is sent `resync` for every document whose
 * writes it may have missed (none listening, or a subscription gap), and answers with
 * `syncDocument`, a two-way catch-up that never replaces the helper's replica, falling back
 * to `openDocument` only when the helper holds no replica (`code: 'NOT_OPEN'`).
 *
 * Failures reject with an `Error` whose `code` is the helper's (`TOO_LARGE`, `NOT_OPEN`,
 * `UNAVAILABLE`, …).
 */
export interface LocalAgentHost {
  /** `null` unbinds: the helper ends the session, and every document is resynced on the next bind. */
  bindPrincipal(principalId: string | null): Promise<void>;
  /** Serves an agent RPC request (`…/rpc/<procedure>`); aborting its signal cancels it. */
  fetch(request: Request): Promise<Response>;
  openDocument(
    documentId: string,
    snapshot: Uint8Array,
    libraryId?: string,
    /**
     * `unused`: nobody asked for this copy, so no unfinished run may continue in it.
     * `updates`: what follows the snapshot, in order; together they are the document.
     */
    options?: {
      hosted?: true;
      unused?: true;
      updates?: readonly Uint8Array[];
    },
  ): Promise<void>;
  /** Any size up to the document bound: the host parts what one frame cannot carry. */
  pushEditorUpdate(
    documentId: string,
    update: Uint8Array,
    libraryId?: string,
  ): Promise<void>;
  /**
   * Sends the editor's state vector; the helper streams what the editor lacks as agent
   * updates and answers its own state vector, against which the editor pushes what the
   * replica lacks. Rejects `NOT_OPEN` when the helper holds no replica of the document.
   */
  syncDocument(
    documentId: string,
    stateVector: Uint8Array,
    libraryId?: string,
    options?: { unused?: true },
  ): Promise<Uint8Array>;
  closeDocument(documentId: string, libraryId?: string): Promise<void>;
  subscribeAgentUpdates(
    listener: (update: LocalAgentUpdate) => void,
  ): () => void;
  /**
   * Answers what the agent asks of the editor (a design's geometry, a rendered look) on the
   * agent-updates subscription. One handler: a second registration replaces the first, and
   * the returned function removes it only while it is still the registered one. Without a
   * handler a request is answered `unavailable` at once; a throw is answered `failed`. The
   * signal aborts when the subscription that carried the request ends.
   */
  handleEditorRequests(
    handler: (
      request: LocalAgentEditorRequest,
      signal: AbortSignal,
      observe?: LocalAgentEditorWorkObserver,
    ) => Promise<LocalAgentEditorResult>,
  ): () => void;
}

export interface CloseBarrierHandlers {
  beforeClose(): void;
  drain(): Promise<void>;
  /**
   * The close was refused because of `error`, and the window stays. Calling
   * `quitAnyway` leaves without the changes that could not be saved.
   */
  failed?(error: unknown, quitAnyway: () => Promise<void>): void;
}

export type AppUpdateChannel = 'stable' | 'nightly';

export interface AppUpdatePreferences {
  readonly channel: AppUpdateChannel;
  /** The running build, independent of the selected channel and any pending update. */
  readonly version: string;
  readonly waitingForStable: boolean;
}

/** The shell owns the device preference, download, verification and installation. */
export interface AppUpdatesHost {
  /** Report a pending update (including one already ready), or null when withdrawn. */
  subscribeReady(
    listener: (version: string | null) => void,
  ): Promise<() => void>;
  /** Report current and subsequent preferences only on shells with channel selection. */
  subscribePreferences(
    listener: (preferences: AppUpdatePreferences) => void,
  ): Promise<() => void>;
  setChannel(channel: AppUpdateChannel): Promise<AppUpdatePreferences>;
  restart(): Promise<void>;
}

/**
 * How Crystal joins the agent apps on this device (Claude Code, Codex, Cursor…). The choice is
 * the device's, shared by every account on it; the shell keeps it and acts on it on every start.
 */
export interface McpClientSetupHost {
  /** Cheap: the recorded choice, without waking the relay. */
  state(): Promise<McpSetupState>;
  /** The agent apps on this device and what each holds for Crystal. */
  inspect(): Promise<McpClientInspection>;
  /** Direct clients the running relay has seen. */
  observedClients?(): Promise<readonly ObservedMcpClient[]>;
  /** Record the choice; an automatic one adds Crystal to the chosen apps first. */
  apply(choice: McpSetupChoice): Promise<readonly McpClientConfiguration[]>;
  /** Remove this Crystal installation's entry from the chosen external app. */
  disconnect?(client: McpSetupClient): Promise<void>;
}

/**
 * A document preview's parser (WebAssembly) at the pinned CDN copy of the installed viewer
 * version, with the SHA-256 (hex) and size of that copy. Read from the package at build time.
 */
export interface PreviewRuntime {
  readonly url: string;
  readonly sha256: string;
  readonly bytes: number;
}

/** A shell that keeps the previews' parsers in its own store: fetched once, then offline. */
export interface PreviewRuntimeHost {
  /** The verified parser, downloading it first if the store does not hold it yet. */
  load(runtime: PreviewRuntime): Promise<ArrayBuffer>;
}

export interface ClientHost {
  /** Raw native envelopes remain in the shell; the shared product sees metadata only. */
  nativeDiagnostics?: {
    /** One-shot metadata from the previous editor page, scoped to diagnostic consent. */
    syncWebContentDiagnostic?(
      receipt: {
        generation: string;
        expiresAt: number;
      } | null,
    ): Promise<{
      eventId: string;
      timestamp: number;
      /** Codes of `webContentLoss.ts`, which drops any other before a report is kept. */
      reason: string;
      platform: string;
      windowState: string | null;
      memoryPressure: string | null;
      recovery: string | null;
      appAgeMs: number;
      pageAgeMs: number | null;
      pageMemoryMb: number | null;
      losses: number;
      recoveredAfterMs: number;
      /** Whether the computer has more than 16 GB, where a page may grow larger. */
      largeMemory: boolean | null;
      /** How long the page had been out of sight; 0 while in sight. */
      outOfSightMs: number | null;
      /** Null when the page never told its state. */
      pageState: {
        /** Since the page last told it. */
        ageMs: number;
        fileOpen: boolean;
        fileLayers: number | null;
        filesOpened: number;
        closedFilesInMemory: number;
        agentWorking: boolean;
        textCoreMb: number;
        checkpointRunning: boolean;
      } | null;
    } | null>;
    /**
     * Has the shell keep the page's state for the report of a lost page. Reads
     * it now, and again when the shell's own part of the page changes.
     */
    reportPageState?(
      read: () => {
        inSight: boolean;
        fileOpen: boolean;
        /** Of the pages already loaded; null while a write is open. */
        fileLayers: number | null;
        /** Since the page loaded. */
        filesOpened: number;
        /** Closed, but not reclaimed yet. */
        closedFilesInMemory: number;
        agentWorking: boolean;
      },
    ): Promise<void>;
    setIdentity(authorization: string | null): Promise<void>;
    setPrivacyPolicy(policy: {
      allowed: boolean;
      accountId?: string;
      consent?: {
        accountGeneration: number;
        deviceGeneration: number;
        deviceId: string;
      };
    }): Promise<void>;
    pending(): Promise<
      readonly {
        eventId: string;
        size: number;
        owner: string | null;
        release: string;
      }[]
    >;
    upload(eventId: string, authorization: string): Promise<void>;
  };

  runtimeInfo?: {
    platform: Exclude<ProductAnalyticsEvent['platform'], 'unknown'>;
    build: string;
  };
  /** Present only when the shell installs its own updates. */
  appUpdates?: AppUpdatesHost;
  registerCloseBarrier?(handlers: CloseBarrierHandlers): Promise<() => void>;
  /** Acquire native device integrations after product access is verified. */
  startDeviceServices?(
    signal: AbortSignal,
  ): Promise<() => void | Promise<void>>;
  /** Present only when the host owns a durable local file library. */
  localLibrary?: LocalLibraryHost;
  localLibraryIdentity?: LocalLibraryIdentityStore;
  /** Public web product origin for portable sharing URLs; null means unavailable. */
  publicApplicationOrigin?(): string | null;
  /** System browser links. Hidden page capture requires its own isolated host methods. */
  browser?: BrowserHost;
  /** Absent, a preview fetches its parser from the CDN through the browser's HTTP cache. */
  previewRuntimes?: PreviewRuntimeHost;
  navigation: NavigationHost;
  files: FileHost;
  renderer: RendererHost;
  detachedRenderer: SceneRasterizerHostFactoryV1;
  /** Render the request-owned design away from the editor interaction thread. */
  /**
   * Render a design away from the editor's interaction thread (a look, an export). Absent, it
   * renders on the editor's thread through `detachedRenderer`.
   */
  renderDetached?: import('../features/detached-render/detachedRenderJob').RenderDetachedOffThread;
  retainDetachedRender?(): () => void;
  /**
   * Measure the supplied design off the interaction thread when the host can reproduce its
   * metrics: the canvas's (`provider`), or with no canvas open (`null`, a file worked on in
   * the background) the faces `loadFonts` answers. `null` when it cannot.
   */
  measureAgentGeometry?(
    request: Extract<LocalAgentEditorRequest, { op: 'geometry' }>,
    provider: TextLayoutMetricsProvider | null,
    loadFonts: (
      usages: readonly UsedFontUsage[],
      signal: AbortSignal,
    ) => Promise<SceneFonts>,
    signal: AbortSignal,
    observer?: LocalAgentEditorWorkObserver,
  ): Promise<LocalAgentGeometryResult | null>;
  /** Keep {@link measureAgentGeometry} warm (and prime it with `provider`'s fonts) until released. */
  retainAgentGeometry?(provider: TextLayoutMetricsProvider | null): () => void;
  /**
   * Run Crystal at full speed until released, even where the user cannot see its window. It
   * keeps neither the display nor the computer awake. Absent where the platform has no such
   * control (a browser schedules its own tabs).
   */
  holdBackgroundWork?(): () => void;
  /** Stop pending cleanup of the previous canvas before loading a file. */
  cancelCanvasCleanup?(): void;
  configureViewport(document: Document): () => void;
  sessionCarrier: SessionCarrier;
  /** Present when the host can sample colors outside the application. */
  colorSampler?: ColorSamplerHost;
  /** Only the macOS app has a bundled local AI executor. */
  localAi?: LocalAiHost;
  /** Only the macOS app runs the design agent on the device, through the same helper. */
  localAgent?: LocalAgentHost;
  /** Local MCP started and owned by the desktop shell. */
  mcp?: {
    readonly relayOrigin: string;
    resolveRelayOrigin?(): Promise<string>;
    authorizeLocalHost?(
      binding: McpHostBinding,
      scope: LocalMcpHostScope,
      expiresAt: number,
    ): Promise<LocalMcpHostAuthorization>;
    /** Present when the shell can add Crystal to the agent apps on this device. */
    readonly clientSetup?: McpClientSetupHost;
  };
  /** Present only when the shell can persist development profile recordings. */
  profileRecording?: ProfileRecordingHost;
  /** Present only in development hosts that expose native IPC timings. */
  performanceDiagnostics?: PerformanceDiagnosticsHost;
}
