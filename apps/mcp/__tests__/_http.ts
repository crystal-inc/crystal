import assert from 'node:assert/strict';
import type { Server } from 'node:http';

export function portOf(server: Server): number {
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return address.port;
}

/**
 * A relay that found `occupied` taken moved to a later port. Which one is the machine's: the
 * relay takes the next free port, and the ports just above an ephemeral test port may be held
 * by any other process, so a test cannot expect exactly `occupied + 1`.
 */
export function assertMovedPast(origin: string, occupied: number): void {
  const port = Number(new URL(origin).port);
  assert.ok(
    port > occupied,
    `expected ${origin} to move past occupied port ${occupied}`,
  );
}

export async function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
