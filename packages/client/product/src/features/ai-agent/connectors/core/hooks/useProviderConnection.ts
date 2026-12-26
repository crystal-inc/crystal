import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import {
  AgentApiKeySchema,
  type AcpAgentId,
  type ManagedProvider,
} from '@repo/api-contracts';
import type { LocalAiHost } from '@/platform';
import { isAcpAgentId } from '../../../domain/deviceAgents';

/** The method that takes the typed key when a caller does not say: a native provider's `api`. */
const NATIVE_API_METHOD = 'api';

/**
 * Connects one device agent: a native provider through `connect`, an ACP agent through
 * `connectAgent` with the id of its sign-in method (and the typed key for its API-key method).
 */
export function useProviderConnection<
  Method extends string = 'subscription' | 'api',
>({
  provider,
  name,
  defaultMethod,
  apiKeyMethod = NATIVE_API_METHOD,
  connect,
  connectAgent,
  onConnected,
}: {
  provider: ManagedProvider | AcpAgentId;
  name: string;
  defaultMethod: Method;
  /** The method whose request carries the typed key; `null` when there is none. */
  apiKeyMethod?: string | null;
  connect?: LocalAiHost['connectProvider'];
  connectAgent?: LocalAiHost['connectAgent'];
  onConnected?(signal: AbortSignal): void | Promise<void>;
}) {
  // What the user picked; until then, and again after `resetMethod`, the default decides.
  const [choice, changeChoice] = useState<Method | null>(null);
  const method = choice ?? defaultMethod;
  const usesKey = apiKeyMethod !== null && method === apiKeyMethod;
  const send = isAcpAgentId(provider) ? connectAgent : connect;
  const [apiKey, setApiKey] = useState('');
  // A typed key must be one the host can use: an agent's by its contract, a native one's by being there.
  const canConnect =
    !usesKey ||
    (isAcpAgentId(provider)
      ? AgentApiKeySchema.safeParse(apiKey).success
      : apiKey.trim().length > 0);
  const [connectionStatus, setConnectionStatus] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const active = useRef<AbortController | null>(null);
  useMountEffect(() => () => {
    active.current?.abort();
    active.current = null;
  });
  const stop = () => {
    active.current?.abort();
    active.current = null;
    setPending(false);
    setConnectionStatus(null);
    setApiKey('');
  };
  /** Forgets a hand-picked method, so the default decides again. */
  const resetMethod = () => changeChoice(null);
  const connectNow = async () => {
    if (!send || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    const key = apiKey;
    setApiKey('');
    setConnectionError(null);
    try {
      setConnectionStatus(
        usesKey ? `Connecting ${name} API…` : `Starting ${name} sign-in…`,
      );
      let connected: string | null = null;
      if (isAcpAgentId(provider)) {
        const result = await (usesKey
          ? connectAgent?.(provider, method, controller.signal, key.trim())
          : connectAgent?.(provider, method, controller.signal));
        if (result?.phase === 'connected')
          connected = `${name} connected with ${usesKey ? 'API' : 'subscription'}.`;
      } else {
        const request = usesKey
          ? { action: 'start' as const, method: 'api' as const, apiKey: key }
          : { action: 'start' as const, method: 'subscription' as const };
        const result = await connect?.(
          provider,
          request,
          controller.signal,
          () => {
            if (!controller.signal.aborted)
              setConnectionStatus(`Complete ${name} sign-in in your browser…`);
          },
        );
        if (result?.phase === 'connected')
          connected = `${name} connected with ${result.method === 'api' ? 'API' : 'subscription'}${result.accountLabel ? ` (${result.accountLabel})` : ''}.`;
      }
      if (!controller.signal.aborted && connected) {
        if (onConnected) {
          setConnectionStatus(null);
          await onConnected(controller.signal);
        }
        if (!controller.signal.aborted) setConnectionStatus(connected);
      } else if (!controller.signal.aborted) {
        setConnectionStatus(null);
        setConnectionError(`${name} sign-in ended. Try again.`);
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        setConnectionStatus(null);
        const error =
          cause instanceof Error
            ? cause.message
            : typeof cause === 'string'
              ? cause
              : '';
        setConnectionError(
          error.includes('AUTH_STORE_UNAVAILABLE')
            ? provider === 'codex'
              ? 'Check that Codex can access auth.json and that the file is neither a symbolic link nor a hard link. Crystal also needs permission to create symbolic links for isolated sessions.'
              : `${name} credential store is unavailable. Check storage access and try again.`
            : error.includes('AUTH_BROWSER_UNAVAILABLE')
              ? `Couldn’t open the sign-in browser. Check your default browser and try again.`
              : `Couldn’t connect ${name}. Check your account and try again.`,
        );
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  };
  const setMethod = (method: Method) => {
    changeChoice(method);
    setConnectionStatus(null);
  };
  return {
    method,
    setMethod,
    apiKey,
    setApiKey,
    connectionStatus,
    connectionError,
    canConnect,
    pending,
    stop,
    resetMethod,
    connectNow,
  };
}
