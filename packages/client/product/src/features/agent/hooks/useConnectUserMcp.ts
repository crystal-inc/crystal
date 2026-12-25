import { useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { getClientHost } from '@/platform';

export function useConnectUserMcp(onSettled: () => void) {
  const active = useRef<AbortController | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(new Set());

  useMountEffect(() => () => {
    const controller = active.current;
    active.current = null;
    controller?.abort();
  });

  async function connect(serverId: string): Promise<void> {
    const host = getClientHost().localAi;
    if (!host?.connectUserMcp) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setPendingId(serverId);
    let result: Awaited<ReturnType<NonNullable<typeof host.connectUserMcp>>>;
    try {
      result = await host.connectUserMcp(serverId, controller.signal);
    } catch {
      result = 'failed';
    }
    if (active.current !== controller) return;
    active.current = null;
    setPendingId(null);
    if (result !== 'cancelled') {
      setFailedIds((previous) => {
        const next = new Set(previous);
        if (result === 'failed') next.add(serverId);
        else next.delete(serverId);
        return next;
      });
    }
    onSettled();
  }

  return { connect, pendingId, failedIds };
}
