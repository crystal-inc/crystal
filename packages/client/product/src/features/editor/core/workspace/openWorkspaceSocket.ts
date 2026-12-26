import { optionalBearerCarrier } from '@/features/auth/sessionCarrier';

/** Resolve the installed host at connection time, including on reauthorization. */
export function openWorkspaceSocket(
  endpoint: string,
  protocols: readonly string[],
): WebSocket {
  const open = optionalBearerCarrier()?.openRealtimeSocket;
  return open
    ? open(endpoint, [...protocols])
    : new WebSocket(endpoint, [...protocols]);
}
