/**
 * The origin of a document schema upgrade a client applies to its OWN copy while
 * opening it: the registered migration steps run on state a peer or the server
 * already holds (an authoritative head still at an older schema).
 *
 * Such a write is never published. A client without edit authority may not
 * write the shared document at all, and publishing the version move is the
 * server's own migration to make (the server upgrades its stored copy; a peer
 * at the new schema opens the old one by upgrading locally). The realtime
 * outbox therefore skips every update under this origin, and history does not
 * track it, so it is not an undo entry either.
 *
 * Limit: the write still lives in the local Yjs document, so a later
 * whole-state catch-up (sent after a failed outbound update) carries it.
 */
export const WORKSPACE_SCHEMA_UPGRADE_ORIGIN: Readonly<{
  kind: 'workspace-schema-upgrade';
}> = Object.freeze({ kind: 'workspace-schema-upgrade' });

export function isWorkspaceSchemaUpgradeOrigin(origin: unknown): boolean {
  return origin === WORKSPACE_SCHEMA_UPGRADE_ORIGIN;
}
