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

export interface ProfileRecordingStart {
  startedAtUnixMs: number;
  platform: string;
  build: string;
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
  /** Present only when the shell can persist development profile recordings. */
  profileRecording?: ProfileRecordingHost;
}
