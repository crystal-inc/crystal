import {
  MANAGED_PROVIDER_IDENTITIES,
  type AgentAvailabilityDiagnostic,
  type AgentModelDiscovery,
  type ManagedProvider,
  type LocalAiAssignment,
} from '@repo/api-contracts';
import type { LocalAiHost } from '@/platform';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { ApiClient } from '@/shared/api/client';
import type { HelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import {
  AGENT_RECONNECT_DELAYS_MS,
  LOST_AGENT_RECONNECT_DELAY_MS,
} from './agentReconnectDelays';
import {
  createLocalAiConnection,
  type LocalAiConnection,
} from './localAiConnection';

/** Whether this device's local AI is usable now, and the connection the server addresses it by. */
export type AiDeviceConnection =
  | Readonly<{ kind: 'connected'; deviceId: string; connectionId: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: AgentAvailabilityDiagnostic }>;

export const LOCAL_AI_DEVICE_REQUIRED_DIAGNOSTIC: AgentAvailabilityDiagnostic =
  {
    code: 'agent.device-required',
    message: 'Local AI requires the macOS app.',
  };
export const LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC: AgentAvailabilityDiagnostic =
  {
    code: 'agent.device-disconnected',
    message: 'Local AI is unavailable on this device.',
  };

export type AiDeviceConnectionStatus =
  | 'idle'
  | 'connected'
  | 'reconnecting'
  | 'lost';

export interface AiExecutionService {
  getConnectionStatus(): AiDeviceConnectionStatus;
  subscribeConnectionStatus(listener: () => void): () => void;
  retryDeviceConnection(): Promise<AiDeviceConnection>;
  connectDevice(): Promise<AiDeviceConnection>;
  discoverDeviceModels(): Promise<readonly AgentAvailabilityDiagnostic[]>;
  subscribeConnected(
    listener: (
      device: Extract<AiDeviceConnection, { kind: 'connected' }>,
    ) => void,
  ): () => void;
  dispose(): Promise<void>;
}

/** Application-lifetime device connection for agent sessions. */
export function createAiExecutionService({
  localHost,
  session,
  api,
  beforeAssignment,
  principals,
  reconnectDelaysMs = AGENT_RECONNECT_DELAYS_MS,
}: {
  localHost?: () => LocalAiHost | undefined;
  session: BrowserAuthSession;
  api: ApiClient;
  beforeAssignment?(assignment: LocalAiAssignment): boolean;
  /** The helper principal shared with the on-device agent. */
  principals?: HelperPrincipalLease;
  reconnectDelaysMs?: readonly number[];
}): AiExecutionService {
  let connection: LocalAiConnection | null = null;
  let principalKey: string | null = null;
  let disposed = false;
  let retiring: Promise<void> = Promise.resolve();
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempt = 0;
  let lastConnectedId: string | null = null;
  let connectionStatus: AiDeviceConnectionStatus = 'idle';
  let connecting: Promise<AiDeviceConnection> | null = null;
  const statusListeners = new Set<() => void>();
  const setStatus = (next: AiDeviceConnectionStatus) => {
    if (connectionStatus === next) return;
    connectionStatus = next;
    for (const listener of statusListeners) listener();
  };
  let discoveryGeneration = 0;
  let discoveryRevision = 0;
  let discoveryWork: Promise<readonly AgentAvailabilityDiagnostic[]> | null =
    null;
  let latestDiscovery: AgentModelDiscovery = { models: [], diagnostics: [] };
  const connectedListeners = new Set<
    (device: Extract<AiDeviceConnection, { kind: 'connected' }>) => void
  >();
  const clearReconnect = () => {
    if (reconnectTimer !== null) clearTimeout(reconnectTimer);
    reconnectTimer = null;
  };
  const currentPrincipal = () => {
    const snapshot = session.getSnapshot();
    return snapshot.status === 'authenticated'
      ? `${snapshot.principal.userId}:${snapshot.principal.sessionId}`
      : null;
  };
  const retire = (): Promise<void> => {
    discoveryGeneration += 1;
    latestDiscovery = { models: [], diagnostics: [] };
    discoveryWork = null;
    clearReconnect();
    const old = connection;
    connection = null;
    principalKey = null;
    lastConnectedId = null;
    reconnectAttempt = 0;
    connecting = null;
    setStatus('idle');
    if (old)
      retiring = retiring.then(() => old.dispose()).catch(() => undefined);
    return retiring;
  };
  const unsubscribe = session.subscribe(() => {
    if (
      principalKey !== null &&
      (currentPrincipal() !== principalKey ||
        session.getSnapshot().status !== 'authenticated')
    ) {
      void retire();
    }
  });
  const scheduleReconnect = (): void => {
    if (
      disposed ||
      reconnectTimer !== null ||
      connection === null ||
      currentPrincipal() !== principalKey
    )
      return;
    const fastRetry = reconnectDelaysMs[reconnectAttempt];
    setStatus(fastRetry === undefined ? 'lost' : 'reconnecting');
    if (fastRetry !== undefined) reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void reconnectDevice().catch(() => undefined);
    }, fastRetry ?? LOST_AGENT_RECONNECT_DELAY_MS);
  };
  async function deviceConnection(): Promise<LocalAiConnection> {
    if (disposed) throw new Error('AI_EXECUTION_DISPOSED');
    const host = localHost?.();
    const key = currentPrincipal();
    if (!host || !key) throw new Error('LOCAL_AI_DEVICE_REQUIRED');
    if (connection && principalKey !== key) await retire();
    await retiring;
    if (disposed || currentPrincipal() !== key)
      throw new Error('AI_SESSION_CHANGED');
    if (!connection) {
      const created = createLocalAiConnection({
        host,
        session,
        api,
        beforeAssignment,
        principals,
        onDisconnected: () => {
          if (connection === created) scheduleReconnect();
        },
      });
      connection = created;
      principalKey = key;
    }
    const owner = connection;
    if (disposed || connection !== owner || currentPrincipal() !== key)
      throw new Error('AI_SESSION_CHANGED');
    await owner.start();
    if (disposed || connection !== owner || currentPrincipal() !== key)
      throw new Error('AI_SESSION_CHANGED');
    return owner;
  }
  async function reconnectDevice(): Promise<void> {
    const device = await connectOnce();
    if (device.kind === 'connected') await service.discoverDeviceModels();
  }
  async function connect(): Promise<AiDeviceConnection> {
    if (disposed) throw new Error('AI_EXECUTION_DISPOSED');
    if (!localHost?.())
      return {
        kind: 'unavailable',
        diagnostic: LOCAL_AI_DEVICE_REQUIRED_DIAGNOSTIC,
      };
    const key = currentPrincipal();
    try {
      const live = (await deviceConnection()).current();
      if (live) {
        const device = {
          kind: 'connected' as const,
          deviceId: live.deviceId,
          connectionId: live.connectionId,
        };
        clearReconnect();
        reconnectAttempt = 0;
        setStatus('connected');
        if (lastConnectedId !== live.connectionId) {
          discoveryGeneration += 1;
          latestDiscovery = { models: [], diagnostics: [] };
          discoveryWork = null;
          lastConnectedId = live.connectionId;
          for (const listener of connectedListeners) listener(device);
        }
        return device;
      }
      if (key === currentPrincipal()) scheduleReconnect();
    } catch {
      if (key === currentPrincipal()) scheduleReconnect();
    }
    return {
      kind: 'unavailable',
      diagnostic: LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC,
    };
  }
  function connectOnce(): Promise<AiDeviceConnection> {
    if (connecting) return connecting;
    const work = connect();
    connecting = work;
    void work
      .finally(() => {
        if (connecting === work) connecting = null;
      })
      .catch(() => undefined);
    return work;
  }
  const service: AiExecutionService = {
    subscribeConnected(listener) {
      connectedListeners.add(listener);
      return () => {
        connectedListeners.delete(listener);
      };
    },
    getConnectionStatus: () => connectionStatus,
    subscribeConnectionStatus(listener) {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
    retryDeviceConnection() {
      if (disposed) return Promise.reject(new Error('AI_EXECUTION_DISPOSED'));
      clearReconnect();
      reconnectAttempt = 0;
      if (connecting) return connecting;
      setStatus('reconnecting');
      const work = service.connectDevice();
      void work
        .then(async (device) => {
          if (device.kind === 'connected') await service.discoverDeviceModels();
        })
        .catch(() => undefined);
      return work;
    },
    connectDevice() {
      if (connecting) return connecting;
      if (connectionStatus === 'lost' || reconnectTimer !== null)
        return Promise.resolve({
          kind: 'unavailable',
          diagnostic: LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC,
        });
      return connectOnce();
    },
    discoverDeviceModels() {
      if (discoveryWork) return discoveryWork;
      const work = (async (): Promise<
        readonly AgentAvailabilityDiagnostic[]
      > => {
        const device = await service.connectDevice();
        if (device.kind === 'unavailable') return [device.diagnostic];
        const generation = discoveryGeneration;
        const owner = connection;
        const host = localHost?.();
        if (!owner || !host) return [LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC];
        const current = () =>
          !disposed &&
          generation === discoveryGeneration &&
          connection === owner &&
          owner.current()?.connectionId === device.connectionId;
        const partial = new Map<ManagedProvider, AgentModelDiscovery>();
        for (const { id, adapterId } of MANAGED_PROVIDER_IDENTITIES) {
          const models = latestDiscovery.models.filter(
            (model) => model.deviceModel?.adapterId === adapterId,
          );
          if (models.length) partial.set(id, { models, diagnostics: [] });
        }
        let publication = Promise.resolve();
        const results = await Promise.allSettled(
          MANAGED_PROVIDER_IDENTITIES.map(async ({ id, adapterId }) => {
            const found = await host.discover(undefined, id);
            if (!current()) throw new Error('AI_SESSION_CHANGED');
            partial.set(id, {
              ...found,
              models: found.models.filter(
                (model) => model.deviceModel?.adapterId === adapterId,
              ),
            });
            const discovery = {
              models: [...partial.values()].flatMap((item) => item.models),
              diagnostics: [...partial.values()].flatMap(
                (item) => item.diagnostics,
              ),
            };
            publication = publication.then(async () => {
              if (!current()) throw new Error('AI_SESSION_CHANGED');
              const accepted = await api.localAi.updateDiscovery({
                deviceId: device.deviceId,
                connectionId: device.connectionId,
                revision: ++discoveryRevision,
                discovery,
              });
              if (!current()) throw new Error('AI_SESSION_CHANGED');
              if (!accepted) throw new Error('LOCAL_AI_DISCOVERY_REFUSED');
              latestDiscovery = discovery;
              // A new connection starts with an empty catalogue. Sessions that could not
              // rebind at connect time can resume only after their offer is published.
              for (const listener of connectedListeners) listener(device);
            });
            await publication;
          }),
        );
        if (!current()) throw new Error('AI_SESSION_CHANGED');
        if (
          results.some((result) => result.status === 'rejected') &&
          latestDiscovery.models.length === 0
        )
          return [LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC];
        return latestDiscovery.diagnostics;
      })();
      discoveryWork = work;
      void work
        .finally(() => {
          if (discoveryWork === work) discoveryWork = null;
        })
        .catch(() => undefined);
      return work;
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      await retire();
      connectedListeners.clear();
      statusListeners.clear();
    },
  };
  return service;
}
