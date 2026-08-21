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
 * The gate cancelled every live pairing code, because something spent the
 * window's budget of guesses.
 *
 * The code is the only gate on the bridge, so the shell caps how many times it
 * may be guessed and burns it at the cap rather than delaying the guesser — a
 * delay is a race an attacker widens by dialling in parallel, and a cap is a
 * bounded promise no amount of concurrency changes.
 *
 * Burning has a denial of service of its own: a page that can reach the port can
 * end every window the user opens, five guesses at a time. What makes that the
 * better trade is that it is LOUD, and THIS is the channel that makes it loud.
 * The guesser gets a 401 naming the burn, but a browser hands a failed WebSocket
 * handshake to script as a bare close with no body, so no client can be relied
 * on to carry it back — and the person who needs to hear it is the one watching
 * Crystal, not the one doing the guessing.
 */
export interface LocalBridgePairingBurnV1 {
  /**
   * How many live codes the cancellation took.
   *
   * At least one: the shell reports a burn only when there was something live
   * to burn, so a stranger knocking at the port while nobody is pairing raises
   * nothing. More than one only when the user asked for several codes without
   * using them.
   */
  readonly codesBurned: number;
  /** How many code-shaped guesses the window was asked to check before it went. */
  readonly guesses: number;
}

/**
 * The loopback listener local clients reach Crystal's document API through.
 *
 * The shell owns the socket and the gate — bind only the IPv4 and IPv6 loopback
 * addresses reached by `localhost`, refuse every connection without a valid
 * pairing code or session token — and hands the product opaque frames. The
 * product owns the protocol, so a shell cannot be the place a malformed message
 * turns into behaviour.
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
  /**
   * A pairing window was cancelled because something guessed at it too often.
   *
   * REQUIRED rather than optional, unlike `localBridge` itself. Optionality is
   * how this codebase says "a shell may not be able to do that", and every shell
   * that can hold the gate can say when the gate fired — the announcement is not
   * a second capability, it is the other half of the one above. A shell allowed
   * to bind the socket and stay quiet about the burn would reintroduce exactly
   * the silence this exists to close: a code that stopped working for no reason
   * anybody could see.
   */
  onPairingBurned(listener: (burn: LocalBridgePairingBurnV1) => void): () => void;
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
