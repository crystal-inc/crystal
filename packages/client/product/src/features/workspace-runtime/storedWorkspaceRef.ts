import {
  parseWorkspaceRef,
  type WorkspaceRef,
  type WorkspaceOrigin,
} from '@repo/workspace';
export type StoredWorkspaceRef = Readonly<{
  workspaceId: string;
  origin:
    | Extract<WorkspaceOrigin, { kind: 'local' }>
    | Omit<Extract<WorkspaceOrigin, { kind: 'hosted' }>, 'sessionId'>;
}>;
/** UI state retains logical resource identity; a live server session is recaptured. */
export function persistWorkspaceRef(input: WorkspaceRef): StoredWorkspaceRef {
  const ref = parseWorkspaceRef(input);
  if (ref.origin.kind === 'local') return ref;
  const { sessionId: _sessionId, ...origin } = ref.origin;
  return { workspaceId: ref.workspaceId, origin };
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid stored workspace reference');
  return value as Record<string, unknown>;
}
function identity(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 4096)
    throw new Error('Invalid stored workspace identity');
  return value;
}
function keys(value: Record<string, unknown>, allowed: readonly string[]) {
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    throw new Error('Unexpected stored workspace field');
}
export function parseStoredWorkspaceRef(value: unknown): StoredWorkspaceRef {
  const ref = record(value);
  keys(ref, ['workspaceId', 'origin']);
  const workspaceId = identity(ref.workspaceId),
    origin = record(ref.origin);
  if (origin.kind === 'local')
    return persistWorkspaceRef(parseWorkspaceRef(value));
  keys(origin, ['kind', 'endpoint', 'accountId', 'linkId']);
  if (origin.kind !== 'hosted')
    throw new Error('Invalid stored workspace origin');
  const endpoint = new URL(identity(origin.endpoint));
  if (
    !['http:', 'https:'].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  )
    throw new Error('Invalid stored workspace endpoint');
  return {
    workspaceId,
    origin: {
      kind: 'hosted',
      accountId: identity(origin.accountId),
      endpoint: endpoint.href,
      ...(origin.linkId === undefined
        ? {}
        : { linkId: identity(origin.linkId) }),
    },
  };
}
export function restoreWorkspaceRef(
  input: unknown,
  identity: { accountId: string; sessionId?: string; endpoint?: string },
): WorkspaceRef {
  const saved = parseStoredWorkspaceRef(input);
  if (saved.origin.accountId !== identity.accountId)
    throw new Error('Stored workspace belongs to another account');
  if (saved.origin.kind === 'local') return parseWorkspaceRef(saved);
  if (
    !identity.sessionId ||
    !identity.endpoint ||
    new URL(identity.endpoint).href !== saved.origin.endpoint
  )
    throw new Error('Hosted workspace identity is unavailable');
  return parseWorkspaceRef({
    ...saved,
    origin: { ...saved.origin, sessionId: identity.sessionId },
  });
}
export function storedWorkspaceRefKey(input: StoredWorkspaceRef): string {
  const { workspaceId, origin } = parseStoredWorkspaceRef(input);
  return JSON.stringify(
    origin.kind === 'local'
      ? ['workspace', 'local', origin.accountId, origin.libraryId, workspaceId]
      : [
          'workspace',
          'hosted',
          origin.accountId,
          origin.endpoint,
          origin.linkId ?? null,
          workspaceId,
        ],
  );
}

export function parseStoredWorkspaceRefKey(key: string): StoredWorkspaceRef {
  const parts: unknown = JSON.parse(key);
  if (!Array.isArray(parts) || parts[0] !== 'workspace')
    throw new Error('Invalid stored workspace key');
  if (parts[1] === 'local' && parts.length === 5)
    return parseStoredWorkspaceRef({
      workspaceId: parts[4],
      origin: { kind: 'local', accountId: parts[2], libraryId: parts[3] },
    });
  if (parts[1] === 'hosted' && parts.length === 6)
    return parseStoredWorkspaceRef({
      workspaceId: parts[5],
      origin: {
        kind: 'hosted',
        accountId: parts[2],
        endpoint: parts[3],
        ...(parts[4] === null ? {} : { linkId: parts[4] }),
      },
    });
  throw new Error('Invalid stored workspace key');
}
