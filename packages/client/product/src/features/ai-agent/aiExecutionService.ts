import type { AgentAvailabilityDiagnostic } from '@repo/api-contracts';
import type { LocalAiHost } from '@/platform';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import type { ApiClient } from '@/shared/api/client';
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

export interface AiExecutionService {
  connectDevice(): Promise<AiDeviceConnection>;
  dispose(): Promise<void>;
}

/** Application-lifetime device connection for agent sessions. */
export function createAiExecutionService({
  localHost,
  session,
  api,
}: {
  localHost?: () => LocalAiHost | undefined;
  session: BrowserAuthSession;
  api: ApiClient;
}): AiExecutionService {
  let connection: LocalAiConnection | null = null;
  let principalKey: string | null = null;
  let credential: string | null = null;
  let disposed = false;
  let retiring: Promise<void> = Promise.resolve();
  const currentPrincipal = () => {
    const snapshot = session.getSnapshot();
    return snapshot.status === 'authenticated'
      ? `${snapshot.principal.userId}:${snapshot.principal.sessionId}`
      : null;
  };
  const retire = (): Promise<void> => {
    const old = connection;
    connection = null;
    principalKey = null;
    credential = null;
    if (old)
      retiring = retiring.then(() => old.dispose()).catch(() => undefined);
    return retiring;
  };
  const unsubscribe = session.subscribe(() => {
    if (
      principalKey !== null &&
      (currentPrincipal() !== principalKey ||
        session.getSnapshot().status !== 'authenticated' ||
        session.requireRequestAuthorization().credential !== credential)
    )
      void retire();
  });
  async function deviceConnection(): Promise<LocalAiConnection> {
    if (disposed) throw new Error('AI_EXECUTION_DISPOSED');
    const host = localHost?.();
    const key = currentPrincipal();
    if (!host || !key) throw new Error('LOCAL_AI_DEVICE_REQUIRED');
    const currentCredential = session.requireRequestAuthorization().credential;
    if (
      connection &&
      (principalKey !== key || credential !== currentCredential)
    )
      await retire();
    await retiring;
    if (!connection) {
      connection = createLocalAiConnection({ host, session, api });
      principalKey = key;
      credential = currentCredential;
    }
    await connection.start();
    return connection;
  }
  const service: AiExecutionService = {
    async connectDevice() {
      if (disposed) throw new Error('AI_EXECUTION_DISPOSED');
      if (!localHost?.())
        return {
          kind: 'unavailable',
          diagnostic: LOCAL_AI_DEVICE_REQUIRED_DIAGNOSTIC,
        };
      try {
        const live = (await deviceConnection()).current();
        return live
          ? {
              kind: 'connected',
              deviceId: live.deviceId,
              connectionId: live.connectionId,
            }
          : {
              kind: 'unavailable',
              diagnostic: LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC,
            };
      } catch {
        return {
          kind: 'unavailable',
          diagnostic: LOCAL_AI_DEVICE_DISCONNECTED_DIAGNOSTIC,
        };
      }
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      await retire();
    },
  };
  return service;
}
