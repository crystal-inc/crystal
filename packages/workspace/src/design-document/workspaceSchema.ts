export const CURRENT_WORKSPACE_SCHEMA_VERSION = 6 as const;

export class WorkspaceSchemaVersionError extends Error {
  readonly code = 'UnsupportedWorkspaceSchemaVersion' as const;
  readonly version: unknown;

  constructor(version: unknown) {
    super(`Unsupported workspace schema version: ${String(version)}`);
    this.version = version;
    this.name = 'WorkspaceSchemaVersionError';
  }
}

export function assertCurrentWorkspaceSchemaVersion(version: unknown): void {
  if (version !== CURRENT_WORKSPACE_SCHEMA_VERSION) {
    throw new WorkspaceSchemaVersionError(version);
  }
}
