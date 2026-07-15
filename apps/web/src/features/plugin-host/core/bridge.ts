/**
 * The plugin-host postMessage bridge (R4) — the transport between PLUGIN MAIN
 * (the R3 session, scene access, no DOM) and PLUGIN UI (a sandboxed `<iframe>`,
 * DOM + network, no scene). Both Figma and Penpot use exactly this two-context
 * model; the bridge is the neutral pipe, and the SDK façades own their envelopes
 * ({@link https://www.figma.com/plugin-docs/ figma wraps `{ pluginMessage }`;
 * penpot passes through) — the bridge moves the RAW payload verbatim in both
 * directions.
 *
 * ## postMessage bridge: security model
 *
 * The plugin UI runs in a `sandbox="allow-scripts"` iframe WITHOUT
 * `allow-same-origin`. Such an iframe has an **opaque origin serialized as the
 * string `"null"`** (see MDN `Window.postMessage` + the HTML sandbox spec), so an
 * inbound `MessageEvent.origin === "null"` for every message it posts — origin
 * string filtering is therefore useless here. The robust, spoof-resistant filter
 * is **source identity**: `event.source === iframe.contentWindow`. Only the window
 * object we ourselves mounted can be that exact reference; a message from any
 * other frame, extension, or the HMR channel fails the check and is dropped
 * silently (it was never meant for us — not an anomaly, so no warning).
 *
 * main→UI uses `iframe.contentWindow.postMessage(payload, '*')`. The `'*'`
 * targetOrigin is correct and safe here precisely BECAUSE the target is a
 * null-origin sandboxed window we control by reference: we can't name its opaque
 * origin, and we only ever hold our own iframe's `contentWindow`, so there is no
 * cross-origin leak. Figma and Penpot both target the iframe window with `'*'`
 * for the same reason.
 *
 * Never-silent (Rule 2): a message whose `source` DOES match our iframe but is
 * malformed (`data === undefined`) or oversized (> {@link MAX_PLUGIN_MESSAGE_BYTES})
 * is DROPPED and a dev `console.warn` is emitted — never delivered to the plugin,
 * never a silent no-op. The size cap is a denial-of-service guard: a compromised
 * or buggy UI cannot flood main with an unbounded structured-clone payload.
 */

import { env } from '@/env';
import {
  RequestLedger,
  authorizeRpcMethod,
  decodeRpcEnvelope,
  encodeRpcEnvelope,
  type InstalledPluginArtifact,
  type JsonValue,
  type PermissionName,
  type RequestLedgerError,
  type RpcCodecError,
  type RpcTerminal,
} from '@glaze/plugin-runtime';
import { PluginRpcDispatchError } from './rpcDispatcher';

export interface CreatePluginRpcBridgeOptions {
  readonly sessionId: string;
  readonly artifact: InstalledPluginArtifact;
  readonly grantedPermissions: readonly PermissionName[];
  readonly grantedNetworkOrigins?: readonly string[];
  readonly dispatch: (method: string, params: JsonValue) => Promise<JsonValue>;
  readonly send: (bytes: Uint8Array) => Promise<void>;
}

export type PluginRpcBridgeError =
  | RpcCodecError
  | RequestLedgerError
  | { readonly kind: 'SessionMismatch' }
  | { readonly kind: 'InvalidDirection' }
  | { readonly kind: 'TransportFailure' };

export type PluginRpcBridgeResult =
  | { readonly ok: true; readonly effect: 'terminal-sent' }
  | { readonly ok: false; readonly error: PluginRpcBridgeError };

export interface PluginRpcBridge {
  receive(bytes: Uint8Array): Promise<PluginRpcBridgeResult>;
}

function targetOrigin(params: JsonValue): string | undefined {
  if (typeof params !== 'object' || params === null || !('origin' in params)) return undefined;
  return typeof params.origin === 'string' ? params.origin : undefined;
}

export function createPluginRpcBridge(options: CreatePluginRpcBridgeOptions): PluginRpcBridge {
  const ledger = new RequestLedger(options.sessionId);

  const sendTerminal = async (
    result: ReturnType<RequestLedger['complete']>,
  ): Promise<PluginRpcBridgeResult> => {
    if (!result.ok) return result;
    const encoded = encodeRpcEnvelope(result.envelope);
    if (!encoded.ok) return encoded;
    try {
      await options.send(encoded.bytes);
      return { ok: true, effect: 'terminal-sent' };
    } catch {
      return { ok: false, error: { kind: 'TransportFailure' } };
    }
  };

  return {
    async receive(bytes) {
      const decoded = decodeRpcEnvelope(bytes);
      if (!decoded.ok) return decoded;
      const envelope = decoded.envelope;
      if (envelope.sessionId !== options.sessionId) {
        return { ok: false, error: { kind: 'SessionMismatch' } };
      }
      if (envelope.kind === 'terminal') {
        return { ok: false, error: { kind: 'InvalidDirection' } };
      }
      if (envelope.kind === 'cancel') {
        return sendTerminal(ledger.cancel(envelope.requestId, envelope.reason));
      }

      const opened = ledger.begin(envelope.requestId);
      if (!opened.ok) return opened;
      const authorized = authorizeRpcMethod({
        method: envelope.method,
        declaredPermissions: options.artifact.manifest.permissions,
        grantedPermissions: options.grantedPermissions,
        targetOrigin: targetOrigin(envelope.params),
        declaredNetworkOrigins: options.artifact.manifest.network?.allowedOrigins,
        grantedNetworkOrigins: options.grantedNetworkOrigins,
      });
      if (!authorized.ok) {
        const terminal: RpcTerminal = { status: 'error', error: { kind: 'PermissionDenied' } };
        return sendTerminal(ledger.complete(envelope.requestId, terminal));
      }
      try {
        const value = await options.dispatch(envelope.method, envelope.params);
        return sendTerminal(ledger.complete(envelope.requestId, { status: 'success', value }));
      } catch (error) {
        return sendTerminal(ledger.complete(envelope.requestId, {
          status: 'error',
          error: error instanceof PluginRpcDispatchError
            ? { kind: error.kind, message: error.message }
            : { kind: 'HostFailure' },
        }));
      }
    },
  };
}

/** ~1 MB structured-payload cap. A source-matching message above this is dropped + warned. */
export const MAX_PLUGIN_MESSAGE_BYTES = 1024 * 1024;

/** The public bridge surface. R4c's `PluginIframe` calls `registerIframe`; `createUiHost` calls the rest. */
export interface PluginBridge {
  /**
   * Register the mounted plugin-UI iframe's `contentWindow` (call on iframe load;
   * pass `null` on unmount). Only ONE plugin UI at a time in v1 — a new
   * registration replaces the previous.
   */
  registerIframe(win: Window | null): void;
  /** main→UI: post the RAW payload to the registered iframe window (no-op if none registered). */
  postToUI(payload: unknown): void;
  /**
   * UI→main: subscribe to inbound messages from the registered iframe (RAW,
   * unwrapped). Returns an unsubscribe — the caller (a session's `uiHost`) MUST
   * call it on teardown, otherwise the bridge singleton keeps a dead session's
   * handler registered and every future message fans out to it too.
   */
  onMessage(cb: (payload: unknown) => void): () => void;
  /** Tear down the window listener + clear all state. Idempotent. */
  dispose(): void;
}

/** The structural slice of `Window` the bridge listens on (injectable for tests). */
interface BridgeHostWindow {
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void;
}

export interface CreatePluginBridgeOptions {
  /** The window to listen on for UI→main messages. Defaults to the global `window`. */
  hostWindow?: BridgeHostWindow;
}

const DEFAULT_HOST_WINDOW: BridgeHostWindow | undefined =
  typeof window !== 'undefined' ? window : undefined;

function devWarn(message: string, detail?: unknown): void {
  // A dropped SOURCE-MATCHING message is a genuine anomaly worth surfacing in dev;
  // stripped from production builds via the standard `env.MODE` gate.
  if (env.MODE === 'production') return;
  if (detail !== undefined) console.warn(`[plugin-host bridge] ${message}`, detail);
  else console.warn(`[plugin-host bridge] ${message}`);
}

/** Estimate a structured-clone payload's size in bytes (a conservative proxy for the cap). */
function estimatePayloadBytes(payload: unknown): number {
  if (payload instanceof ArrayBuffer) return payload.byteLength;
  if (ArrayBuffer.isView(payload)) return payload.byteLength;
  if (typeof payload === 'string') return payload.length; // UTF-16 code units ≈ bytes; fine as a guard
  try {
    const json = JSON.stringify(payload);
    return json ? json.length : 0;
  } catch {
    // Circular / unserializable → we can't bound it, so treat as over-cap (never-silent reject).
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * Create a plugin bridge. Installs exactly ONE `message` listener on the host
 * window immediately (torn down by {@link PluginBridge.dispose}). Prefer
 * {@link getPluginBridge} for the shared app-wide instance; this factory exists
 * for tests and dependency injection.
 */
export function createPluginBridge(options: CreatePluginBridgeOptions = {}): PluginBridge {
  const hostWindow = options.hostWindow ?? DEFAULT_HOST_WINDOW;
  const callbacks = new Set<(payload: unknown) => void>();
  let registeredWin: Window | null = null;
  let disposed = false;

  const handler = (event: MessageEvent): void => {
    if (registeredWin === null) return; // no UI mounted → nothing is ours
    // SOURCE-IDENTITY filter — the only reliable check for a null-origin sandboxed
    // iframe. A foreign source is not our iframe → silent drop (expected noise).
    if (event.source !== registeredWin) return;

    const data: unknown = event.data;
    if (data === undefined) {
      devWarn('dropped a malformed message (undefined data) from the plugin iframe');
      return;
    }
    const size = estimatePayloadBytes(data);
    if (size > MAX_PLUGIN_MESSAGE_BYTES) {
      devWarn(`dropped an oversized message (${size} > ${MAX_PLUGIN_MESSAGE_BYTES} bytes) from the plugin iframe`);
      return;
    }

    for (const cb of callbacks) {
      try {
        cb(data);
      } catch (err) {
        devWarn('a plugin onMessage callback threw', err);
      }
    }
  };

  hostWindow?.addEventListener('message', handler);

  return {
    registerIframe(win) {
      if (disposed) return;
      registeredWin = win;
    },
    postToUI(payload) {
      registeredWin?.postMessage(payload, '*');
    },
    onMessage(cb) {
      if (disposed) return () => {};
      callbacks.add(cb);
      return () => {
        callbacks.delete(cb);
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      hostWindow?.removeEventListener('message', handler);
      callbacks.clear();
      registeredWin = null;
    },
  };
}

let singleton: PluginBridge | null = null;

/**
 * The shared app-wide bridge instance. R4c wires BOTH the `PluginIframe`
 * (`registerIframe` on load) and the `uiHost` injected into the plugin backend
 * (`postToUI` / `onMessage`) to this single instance so main↔UI share one pipe.
 */
export function getPluginBridge(): PluginBridge {
  if (!singleton) singleton = createPluginBridge();
  return singleton;
}

/**
 * TEST-ONLY: dispose + drop the shared bridge so the next {@link getPluginBridge}
 * returns a fresh instance (a new host-window listener, no carried-over iframe
 * registration or `onMessage` callbacks). Never called by production code — it
 * exists so a DOM test's `it` blocks stay isolated across the module singleton.
 */
export function resetPluginBridgeForTests(): void {
  singleton?.dispose();
  singleton = null;
}
