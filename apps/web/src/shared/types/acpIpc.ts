/**
 * Typed contract for the ACP IPC bridge between the Electron renderer (apps/web)
 * and the Electron main process (apps/desktop).
 *
 * ACP requires spawning an external coding-agent CLI as a SUBPROCESS — which can
 * only happen in the Electron MAIN process (the renderer has no `child_process`).
 * Main owns the subprocess + pipes its stdio; the renderer owns the ACP
 * `ClientSideConnection` (where `ai` + `@agentclientprotocol/sdk` live) and
 * drives it over an IPC-backed byte stream. Main stays a dumb pipe — all ACP
 * protocol logic stays renderer-side, fully reusing the framework-neutral
 * `@repo/ai/features/llm/acp` pieces.
 *
 * The preload script (apps/desktop/src/preload) exposes `window.acp` matching
 * this interface via `contextBridge`. In a non-Electron (browser) build,
 * `window.acp` is absent and `IS_ELECTRON` is false, so the ACP transport branch
 * is never taken.
 */

export interface AcpSpawnRequest {
  /** Stable id for the agent definition (logging). */
  id: string;
  /** The CLI binary to spawn (e.g. `claude`). */
  command: string;
  /** Args passed to the CLI (e.g. `['--acp']`). */
  args: string[];
  /** Working directory for the subprocess. */
  cwd?: string;
}

/** A live ACP subprocess handle, proxied over IPC. */
export interface AcpProcessChannel {
  /** Write bytes to the agent's stdin. */
  write(bytes: Uint8Array): void;
  /** Subscribe to bytes from the agent's stdout. Returns an unsubscribe fn. */
  onData(cb: (bytes: Uint8Array) => void): () => void;
  /**
   * Subscribe to subprocess close. `unexpected` is true when the process exited
   * without an explicit `kill()` (a crash). Returns an unsubscribe fn.
   */
  onClose(cb: (info: { unexpected: boolean }) => void): () => void;
  /** Kill the subprocess. */
  kill(): void;
}

/** OUR MCP HTTP server's live coordinates, owned by the main process. */
export interface AcpMcpConfigIpc {
  url: string;
  token: string;
  name: string;
}

/** The `window.acp` surface the preload exposes in the Electron renderer. */
export interface AcpBridge {
  /**
   * Spawn an ACP agent subprocess in the main process; returns a piped channel
   * SYNCHRONOUSLY. The channel buffers stdin writes until the subprocess is live
   * (main queues them), so the caller can wire streams immediately — matching the
   * synchronous `SpawnFn` shape the framework-neutral `createAgentProcess` expects.
   */
  spawn(request: AcpSpawnRequest): AcpProcessChannel;
  /**
   * The live MCP HTTP server config (url + bearer token) the agent should connect
   * its tools to. Main starts the `@repo/ai-mcp` server and owns the port/token.
   */
  getMcpConfig(): Promise<AcpMcpConfigIpc>;
}

declare global {
  interface Window {
    /** Present only in the Electron renderer (exposed by the desktop preload). */
    acp?: AcpBridge;
  }
}

/** True when running inside the Electron renderer (the ACP bridge is available). */
export const IS_ELECTRON =
  typeof window !== 'undefined' && typeof window.acp !== 'undefined';
