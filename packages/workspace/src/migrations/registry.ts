import { CURRENT_WORKSPACE_SCHEMA_VERSION } from '../design-document/workspaceSchema';
import type { DocumentMigrationRegistry } from './types';

/** The first supported shipped data baseline. No fabricated schema upgrade. */
export const WORKSPACE_YJS_MIGRATIONS: DocumentMigrationRegistry = {
  family: 'workspace/yjs',
  minimumVersion: 5,
  currentVersion: CURRENT_WORKSPACE_SCHEMA_VERSION,
  steps: [],
};

export const WORKSPACE_COMPACT_MIGRATIONS: DocumentMigrationRegistry = {
  family: 'workspace/compact',
  minimumVersion: 5,
  currentVersion: CURRENT_WORKSPACE_SCHEMA_VERSION,
  steps: [],
};
