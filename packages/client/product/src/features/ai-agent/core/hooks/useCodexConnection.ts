import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { LocalAiHost } from '@/platform';

export function useCodexConnection({
  prepare,
  connect,
  onConnected,
}: {
  prepare(): Promise<boolean>;
  connect?: LocalAiHost['connectProvider'];
  onConnected?(): void;
}) {
  const [method, changeMethod] = useState<'subscription' | 'api'>(
    'subscription',
  );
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
    setConnectionStatus('Preparing Codex connection…');
    try {
      if (!(await prepare())) {
        if (!controller.signal.aborted) setConnectionStatus(null);
        return;
      }
      if (controller.signal.aborted) return;
      setConnectionStatus(
        method === 'subscription'
          ? 'Complete Codex sign-in in your browser…'
          : 'Connecting Codex API…',
      );
      const result = await connect('codex', request, controller.signal);
      if (!controller.signal.aborted && result.phase === 'connected') {
        setConnectionStatus(
          `Codex connected with ${result.method === 'api' ? 'API' : 'subscription'}${result.accountLabel ? ` (${result.accountLabel})` : ''}.`,
        );
        onConnected?.();
      } else if (!controller.signal.aborted) {
        setConnectionStatus(null);
        setConnectionError('Codex sign-in ended. Try again.');
      }
    } catch {
      if (!controller.signal.aborted) {
        setConnectionStatus(null);
        setConnectionError(
          'Couldn’t connect Codex. Check your account and try again.',
        );
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPending(false);
      }
    }
  };
  const setMethod = (method: 'subscription' | 'api') => {
    changeMethod(method);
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
    connectNow,
  };
}
