import type {
  FrameMetricsSnapshot,
  RenderCoreHost,
  SceneRasterizerHostFactoryV1,
} from '@repo/renderer';

export type SaveResult = 'saved' | 'cancelled' | 'failed';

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
}

export type ToolbarGlassRole = 'bar' | 'selection' | 'auxiliary';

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
  sync(rects: readonly ToolbarGlassRect[], viewportHeight: number): Promise<ToolbarGlassMode>;
  clear(): Promise<void>;
}

/** A live agent subprocess, seen from the product side as a byte pipe. */
export interface AgentProcessHandleV1 {
  /** Write one chunk to the agent's stdin. */
  write(bytes: Uint8Array): void;
  /** Each stdout chunk, in order. */
  onData(listener: (bytes: Uint8Array) => void): void;
  /** The agent exited. `unexpected` is false when `kill` caused it. */
  onClose(listener: (info: { unexpected: boolean }) => void): void;
  kill(): void;
}

/**
 * Spawning an external coding-agent CLI, for the ACP chat path.
 *
 * The product names an AGENT, never a command line: the host owns the mapping,
 * so a compromised page cannot turn this into arbitrary local execution.
 *
 * PRESENT ONLY where the shell can start a process — the browser build omits it,
 * and the ACP provider is offered only when it is present.
 */
export interface AgentProcessHost {
  /** Agent ids this host knows how to start (e.g. `'claude-code'`). */
  readonly supported: readonly string[];
  spawn(agentId: string): Promise<AgentProcessHandleV1>;
  /**
   * The ABSOLUTE directory the agent should run in.
   *
   * ACP requires one and the product has no filesystem to resolve it from, so
   * the shell — which does — answers.
   */
  workingDirectory(): Promise<string>;
}

/** One authenticated client on the local bridge. */
export interface LocalBridgeConnectionV1 {
  readonly connectionId: string;
  /**
   * The per-pairing token this connection authenticated with. Freshly minted
   * when a one-time pairing code was redeemed, so the product can hand it back
   * for the client to store.
   */
  readonly sessionToken: string;
  /** `true` when a stored token was presented rather than a new code. */
  readonly resumed: boolean;
  /**
   * What the caller claimed in `Origin`.
   *
   * OBSERVED, never a gate. A plugin iframe presents `null`, and so does every
   * sandboxed iframe on every website, so this cannot tell a real client from an
   * attacker. It is a breadcrumb for a log; the token is the gate.
   */
  readonly origin: string | null;
}

/**
 * The loopback listener local clients reach Crystal's document API through.
 *
 * The shell owns the socket and the gate — bind `127.0.0.1`, refuse every
 * connection without a valid pairing code or session token — and hands the
 * product opaque frames. The product owns the protocol, so a shell cannot be the
 * place a malformed message turns into behaviour.
 *
 * PRESENT ONLY where the shell can bind a socket — the browser build omits it,
 * and canvas sync is offered only when it is present.
 */
export interface LocalBridgeHostV1 {
  /**
   * Bind the listener on `port`, or report the port of the one already running.
   *
   * The PRODUCT names the port because the protocol it serves does — a client
   * carries only a pairing code between the two applications, so the address has
   * to be agreed in advance. A taken port is an error, never a quiet move to
   * another one: a bridge nothing will look at is worse than no bridge.
   */
  start(port: number): Promise<{ port: number }>;
  /** Stop accepting and forget every pairing. */
  stop(): Promise<void>;
  /** Mint the short-lived one-time code the user reads out of Crystal. */
  issuePairingCode(): Promise<{ code: string; expiresInMs: number }>;
  /** Push one frame to an open connection. */
  send(connectionId: string, frame: string): Promise<void>;
  onOpen(listener: (connection: LocalBridgeConnectionV1) => void): () => void;
  onFrame(listener: (message: { connectionId: string; frame: string }) => void): () => void;
  onClose(listener: (message: { connectionId: string }) => void): () => void;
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
  /** Present only when the shell can spawn an external agent CLI. */
  agentProcess?: AgentProcessHost;
  /** Present only when the shell can listen on a loopback socket. */
  localBridge?: LocalBridgeHostV1;
}
