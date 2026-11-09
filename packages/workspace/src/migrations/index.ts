export { migrateDocument } from './migrateDocument';
export { planMigration } from './planMigration';
export { DocumentMigrationError } from './DocumentMigrationError';
export { prepareYjsWorkspaceUpgrade } from './prepareYjsWorkspaceUpgrade';
export { prepareCompactWorkspaceUpgrade } from './prepareCompactWorkspaceUpgrade';
export {
  decodeCompactWorkspaceCapture,
  encodeCompactWorkspaceCapture,
} from '../compact/compactWorkspaceSnapshot';
export {
  WORKSPACE_YJS_MIGRATIONS,
  WORKSPACE_COMPACT_MIGRATIONS,
} from './registry';
export type {
  DocumentMigration,
  DocumentMigrationFormat,
  DocumentMigrationRegistry,
  DocumentMigrationResult,
} from './types';
