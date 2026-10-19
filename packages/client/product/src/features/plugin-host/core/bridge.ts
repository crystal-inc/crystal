/**
 * The plugin-host postMessage bridge (R4) — the transport between PLUGIN MAIN
 * (the R3 session, scene access, no DOM) and PLUGIN UI (a sandboxed `<iframe>`,
 * DOM but no ambient network or scene authority). Both Figma and Penpot use this two-context
 * model; the bridge is the neutral pipe, and the SDK façades own their envelopes
 * ({@link https://www.figma.com/plugin-docs/ figma wraps `{ pluginMessage }`;
 * penpot passes through) — the bridge moves the RAW payload verbatim in both
 * directions.
 *
 * ## Security model
 *
 * `PluginIframe` is a host-owned opaque outer frame containing a second opaque
 * plugin-content frame. The plugin's familiar `parent.postMessage` reaches only
 * that outer relay. The application transfers a fresh `MessagePort` to the relay
 * after an exact nonce handshake and thereafter receives no plugin payload on the
 * global `window` channel. The bridge bounds message size and rate, closes on
 * protocol confusion, and replaces the port atomically when the UI session changes.
 */

import {
  RequestLedger,
  authorizeRpcRequest,
  decodeRpcEnvelope,
  encodeRpcEnvelope,
  type InstalledPluginArtifact,
  type JsonValue,
  type PermissionName,
  type RequestLedgerError,
  type RpcCodecError,
  type RpcTerminal,
} from '@crystal/plugin-runtime';
import { PluginRpcDispatchError } from './rpcDispatcher';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { assertWorkspaceCanEdit } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { LocalMutationDeniedError } from '@repo/engine/scene';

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
  if (typeof params !== 'object' || params === null || !('origin' in params))
    return undefined;
  return typeof params.origin === 'string' ? params.origin : undefined;
}

export function createPluginRpcBridge(
  options: CreatePluginRpcBridgeOptions,
): PluginRpcBridge {
  const ledger = new RequestLedger(options.sessionId);
  const document = getCurrentDoc();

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
      const authorized = authorizeRpcRequest({
        method: envelope.method,
        params: envelope.params,
        declaredPermissions: options.artifact.manifest.permissions,
        grantedPermissions: options.grantedPermissions,
        targetOrigin: targetOrigin(envelope.params),
        declaredNetworkOrigins:
          options.artifact.manifest.network?.allowedOrigins,
        grantedNetworkOrigins: options.grantedNetworkOrigins,
      });
      if (!authorized.ok) {
        const terminal: RpcTerminal = {
          status: 'error',
          error: { kind: 'PermissionDenied' },
        };
        return sendTerminal(ledger.complete(envelope.requestId, terminal));
      }
      try {
        if (envelope.method === 'workspace.applyOperations' && document)
          assertWorkspaceCanEdit(document);
        const value = await options.dispatch(envelope.method, envelope.params);
        return sendTerminal(
          ledger.complete(envelope.requestId, { status: 'success', value }),
        );
      } catch (error) {
        return sendTerminal(
          ledger.complete(envelope.requestId, {
            status: 'error',
            error:
              error instanceof LocalMutationDeniedError
                ? { kind: 'PermissionDenied' }
                : error instanceof PluginRpcDispatchError
                  ? { kind: error.kind, message: error.message }
                  : { kind: 'HostFailure' },
          }),
        );
      }
    },
  };
}

/** ~1 MB structured-payload cap. A source-matching message above this is dropped + warned. */
export const MAX_PLUGIN_MESSAGE_BYTES = 1024 * 1024;
export const MAX_PLUGIN_MESSAGES_PER_SECOND = 128;

/** The public bridge surface. R4c's `PluginIframe` calls `registerIframe`; `createUiHost` calls the rest. */
export interface PluginBridge {
  /**
   * Register the mounted plugin-UI iframe's `contentWindow` (call on iframe load;
   * pass `null` on unmount). Only ONE plugin UI at a time in v1 — a new
   * registration replaces the previous.
   */
  registerIframe(win: Window | null, nonce?: string): void;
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

interface BridgePort {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: unknown): void;
  start(): void;
  close(): void;
}

interface BridgeMessageChannel {
  readonly port1: BridgePort;
  readonly port2: Transferable;
}

export interface CreatePluginBridgeOptions {
  readonly createChannel?: () => BridgeMessageChannel;
  readonly now?: () => number;
}

function devWarn(message: string, detail?: unknown): void {
  // A dropped SOURCE-MATCHING message is a genuine anomaly worth surfacing in dev;
  // stripped from production builds via Vite's static build-kind gate.
  if (import.meta.env.PROD) return;
  if (detail !== undefined)
    console.warn(`[plugin-host bridge] ${message}`, detail);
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
 * Create a plugin bridge over a dedicated MessagePort. The global window never
 * receives plugin payloads; it is used once only to transfer a fresh port to the
 * nonce-bound outer iframe bootstrap.
 */
export function createPluginBridge(
  options: CreatePluginBridgeOptions = {},
): PluginBridge {
  const createChannel = options.createChannel ?? defaultMessageChannel;
  const now = options.now ?? (() => performance.now());
  const callbacks = new Set<(payload: unknown) => void>();
  let activePort: BridgePort | null = null;
  let activeNonce: string | null = null;
  let ready = false;
  let rateWindowStarted = 0;
  let rateWindowMessages = 0;
  let disposed = false;

  const closePort = (): void => {
    activePort?.close();
    activePort = null;
    activeNonce = null;
    ready = false;
  };
  const receive = (data: unknown): void => {
    if (!ready) {
      if (
        typeof data === 'object' &&
        data !== null &&
        (data as { kind?: unknown }).kind === 'crystal-plugin-ui-ready' &&
        (data as { nonce?: unknown }).nonce === activeNonce
      ) {
        ready = true;
      } else {
        devWarn('closed a plugin UI channel after an invalid handshake');
        closePort();
      }
      return;
    }
    if (data === undefined) {
      devWarn(
        'dropped a malformed message (undefined data) from the plugin iframe',
      );
      return;
    }
    const size = estimatePayloadBytes(data);
    if (size > MAX_PLUGIN_MESSAGE_BYTES) {
      devWarn(
        `dropped an oversized message (${size} > ${MAX_PLUGIN_MESSAGE_BYTES} bytes) from the plugin iframe`,
      );
      return;
    }
    const timestamp = now();
    if (timestamp - rateWindowStarted >= 1_000) {
      rateWindowStarted = timestamp;
      rateWindowMessages = 0;
    }
    rateWindowMessages += 1;
    if (rateWindowMessages > MAX_PLUGIN_MESSAGES_PER_SECOND) {
      devWarn(
        'closed a plugin UI channel after its message rate exceeded the session policy',
      );
      closePort();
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

  return {
    registerIframe(win, nonce) {
      if (disposed) return;
      closePort();
      if (win === null) return;
      if (!nonce || !/^[A-Za-z0-9_-]{1,128}$/.test(nonce)) {
        devWarn(
          'refused to register a plugin UI without a valid session nonce',
        );
        return;
      }
      const channel = createChannel();
      activePort = channel.port1;
      activeNonce = nonce;
      rateWindowStarted = now();
      rateWindowMessages = 0;
      channel.port1.onmessage = (event) => receive(event.data);
      channel.port1.onmessageerror = () => closePort();
      channel.port1.start();
      win.postMessage({ kind: 'crystal-plugin-ui-handshake', nonce }, '*', [
        channel.port2,
      ]);
    },
    postToUI(payload) {
      if (!ready || !activePort) return;
      const size = estimatePayloadBytes(payload);
      if (size > MAX_PLUGIN_MESSAGE_BYTES) {
        devWarn(
          `refused an oversized host message (${size} > ${MAX_PLUGIN_MESSAGE_BYTES} bytes)`,
        );
        return;
      }
      try {
        activePort.postMessage(payload);
      } catch (error) {
        devWarn('plugin UI message could not be cloned', error);
        closePort();
      }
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
      callbacks.clear();
      closePort();
    },
  };
}

function defaultMessageChannel(): BridgeMessageChannel {
  const channel = new MessageChannel();
  return { port1: channel.port1, port2: channel.port2 };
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
