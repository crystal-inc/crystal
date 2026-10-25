import type { WorkspaceOrigin } from '@repo/workspace';
export class LocalLibraryOpenError extends Error {
  readonly origin: Extract<WorkspaceOrigin, { kind: 'local' }>;
  constructor(
    origin: Extract<WorkspaceOrigin, { kind: 'local' }>,
    cause: unknown,
  ) {
    super('This local library could not be opened.', { cause });
    this.origin = origin;
  }
}
