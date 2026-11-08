export type WorkspaceOrigin =
  | {
      readonly kind: 'local';
      readonly libraryId: string;
      readonly accountId: string;
    }
  | {
      readonly kind: 'hosted';
      readonly endpoint: string;
      readonly accountId: string;
      readonly sessionId: string;
      readonly linkId?: string;
    };

export interface WorkspaceRef {
  readonly workspaceId: string;
  readonly origin: WorkspaceOrigin;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Invalid workspace reference');
  }
  return value as Record<string, unknown>;
}

function identity(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) {
    throw new TypeError('Invalid workspace identity');
  }
  return value;
}

function requireKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): void {
  if (Object.keys(value).some((key) => !keys.includes(key))) {
    throw new TypeError('Unexpected workspace reference field');
  }
}

/** Parse persisted/URL-derived identity without accepting credentials or authority. */
export function parseWorkspaceRef(value: unknown): WorkspaceRef {
  const ref = record(value);
  requireKeys(ref, ['workspaceId', 'origin']);
  const workspaceId = identity(ref.workspaceId);
  const origin = record(ref.origin);
  const accountId = identity(origin.accountId);
  if (origin.kind === 'local') {
    requireKeys(origin, ['kind', 'libraryId', 'accountId']);
    return {
      workspaceId,
      origin: {
        kind: 'local',
        libraryId: identity(origin.libraryId),
        accountId,
      },
    };
  }
  if (origin.kind !== 'hosted') throw new TypeError('Unknown workspace origin');
  requireKeys(origin, ['kind', 'endpoint', 'accountId', 'sessionId', 'linkId']);
  const url = new URL(identity(origin.endpoint));
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new TypeError('Invalid hosted workspace endpoint');
  }
  return {
    workspaceId,
    origin: {
      kind: 'hosted',
      endpoint: url.href,
      accountId,
      sessionId: identity(origin.sessionId),
      ...(origin.linkId === undefined
        ? {}
        : { linkId: identity(origin.linkId) }),
    },
  };
}

/** Tagged tuples keep IDs containing separators distinct across storage owners. */
export function workspaceRefKey(value: WorkspaceRef): string {
  const { workspaceId, origin } = parseWorkspaceRef(value);
  return JSON.stringify(
    origin.kind === 'local'
      ? ['workspace', 'local', origin.libraryId, origin.accountId, workspaceId]
      : [
          'workspace',
          'hosted',
          origin.endpoint,
          origin.accountId,
          origin.sessionId,
          origin.linkId ?? null,
          workspaceId,
        ],
  );
}
