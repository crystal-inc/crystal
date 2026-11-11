/**
 * `@repo/engine/programs` — the file-level registry of program definitions,
 * over the Yjs store ({@link YjsProgramRegistry}) and the compact store
 * ({@link CompactProgramRegistry}).
 */
export {
  ProgramDefinitionError,
  programSourceHash,
  YjsProgramRegistry,
  type ProgramRegistry,
} from './ProgramRegistry';
export { CompactProgramRegistry } from './CompactProgramRegistry';
