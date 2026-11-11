import { CURRENT_WORKSPACE_SCHEMA_VERSION } from '../design-document/workspaceSchema';
import { programsCompactV6 } from './compact/006_programs';
import type { DocumentMigrationRegistry } from './types';
import { programsYjsV6 } from './yjs/006_programs';

/** Schema 5 is the first supported shipped data baseline (1.0.0). */
export const WORKSPACE_YJS_MIGRATIONS: DocumentMigrationRegistry = {
  family: 'workspace/yjs',
  minimumVersion: 5,
  currentVersion: CURRENT_WORKSPACE_SCHEMA_VERSION,
  steps: [programsYjsV6],
};

export const WORKSPACE_COMPACT_MIGRATIONS: DocumentMigrationRegistry = {
  family: 'workspace/compact',
  minimumVersion: 5,
  currentVersion: CURRENT_WORKSPACE_SCHEMA_VERSION,
  steps: [programsCompactV6],
};
