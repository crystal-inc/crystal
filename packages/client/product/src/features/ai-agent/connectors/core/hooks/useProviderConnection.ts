import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { LocalAiHost, ManagedProvider } from '@/platform';
import type { ProviderConnectorDefinition } from '../../catalog/definitions';

export function useProviderConnection({
  provider,
  name,
  defaultMethod,
  prepare,
  connect,
  onConnected,
}: {
  provider: ManagedProvider;
  name: string;
  defaultMethod: ProviderConnectorDefinition['defaultMethod'];
  prepare(): Promise<boolean>;
  connect?: LocalAiHost['connectProvider'];
  onConnected?(): void;
}) {
  // What the user picked; until then, and again after `resetMethod`, the default decides.
  const [choice, changeChoice] = useState<
    ProviderConnectorDefinition['defaultMethod'] | null
  >(null);
  const method = choice ?? defaultMethod;
  const [apiKey, setApiKey] = useState('');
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
    if (!connect || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    const request =
      method === 'api'
        ? { action: 'start' as const, method, apiKey }
        : { action: 'start' as const, method };
    setApiKey('');
    setConnectionError(null);
    setConnectionStatus(`Preparing ${name} connection…`);
    try {
      if (!(await prepare())) {
        if (!controller.signal.aborted) setConnectionStatus(null);
        return;
      }
      if (controller.signal.aborted) return;
      setConnectionStatus(
        method === 'subscription'
          ? `Starting ${name} sign-in…`
          : `Connecting ${name} API…`,
      );
      const result = await connect(provider, request, controller.signal, () => {
        if (!controller.signal.aborted)
          setConnectionStatus(`Complete ${name} sign-in in your browser…`);
      });
      if (!controller.signal.aborted && result.phase === 'connected') {
        setConnectionStatus(
          `${name} connected with ${result.method === 'api' ? 'API' : 'subscription'}${result.accountLabel ? ` (${result.accountLabel})` : ''}.`,
        );
        onConnected?.();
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
            ? `${name} credential store is unavailable. Check storage access and try again.`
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
  const setMethod = (method: ProviderConnectorDefinition['defaultMethod']) => {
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
    pending,
    stop,
    resetMethod,
    connectNow,
  };
}
