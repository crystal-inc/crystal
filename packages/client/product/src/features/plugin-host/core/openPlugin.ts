import type {
  InstalledPluginArtifact,
  PluginInstallation,
  PluginArtifactStoreError,
  PluginArtifactStoreResult,
  JsonValue,
  PluginVm,
  PluginVmExit,
  PluginVmSession,
} from '@crystal/plugin-runtime';
import { createPluginRpcBridge } from './bridge';

export interface InstalledPluginArtifactReader {
  getActive(
    pluginId: string,
  ): Promise<PluginArtifactStoreResult<PluginInstallation | undefined>>;
}

export type OpenPluginError =
  | { readonly kind: 'PluginNotInstalled'; readonly pluginId: string }
  | {
      readonly kind: 'ArtifactStoreError';
      readonly cause: PluginArtifactStoreError;
    }
  | {
      readonly kind: 'RuntimeUnavailable';
      readonly pluginId: string;
      readonly digest: string;
    };

export type OpenPluginResult =
  | {
      readonly ok: true;
      readonly closed: Promise<PluginVmExit>;
      readonly close: () => Promise<void>;
    }
  | { readonly ok: false; readonly error: OpenPluginError };

export interface WebPluginRuntimeHost {
  readonly vm: PluginVm;
  readonly createDispatch: (
    artifact: InstalledPluginArtifact,
    signal: AbortSignal,
  ) => (method: string, params: JsonValue) => Promise<JsonValue>;
}

/** Opens one atomically persisted installation through the sole sandbox VM boundary. */
export async function openPlugin(
  pluginId: string,
  artifacts: InstalledPluginArtifactReader,
  host?: WebPluginRuntimeHost,
): Promise<OpenPluginResult> {
  const active = await artifacts.getActive(pluginId);
  if (!active.ok)
    return {
      ok: false,
      error: { kind: 'ArtifactStoreError', cause: active.error },
    };
  if (!active.value)
    return { ok: false, error: { kind: 'PluginNotInstalled', pluginId } };
  const { artifact, grants } = active.value;
  if (!host) {
    return {
      ok: false,
      error: { kind: 'RuntimeUnavailable', pluginId, digest: artifact.digest },
    };
  }

  const sessionId = crypto.randomUUID();
  const abort = new AbortController();
  const dispatch = host.createDispatch(artifact, abort.signal);
  let session: PluginVmSession | undefined;
  const bridge = createPluginRpcBridge({
    sessionId,
    artifact,
    grantedPermissions: grants.permissions,
    grantedNetworkOrigins: grants.networkOrigins,
    dispatch,
    send: async (bytes) => {
      if (!session) throw new Error('plugin VM transport is not ready');
      await session.post(bytes);
    },
  });
  try {
    session = await host.vm.start({
      artifact,
      sessionId,
      signal: abort.signal,
      receive: async (bytes) => {
        const result = await bridge.receive(bytes);
        if (!result.ok)
          throw new Error(`plugin RPC protocol failed: ${result.error.kind}`);
      },
    });
  } catch {
    abort.abort();
    return {
      ok: false,
      error: { kind: 'RuntimeUnavailable', pluginId, digest: artifact.digest },
    };
  }
  let closed = false;
  return {
    ok: true,
    closed: session.closed,
    close: async () => {
      if (closed) return;
      closed = true;
      abort.abort();
      await session?.stop('host-request');
    },
  };
}
