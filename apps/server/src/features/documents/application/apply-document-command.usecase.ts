import type { CommandResult, DocumentCommand } from '../domain/document.types'
import type { DocumentRuntimePort } from '../domain/ports/document-runtime.port'
import type { DocumentStorePort } from '../domain/ports/document-store.port'

export interface ApplyDocumentCommandDeps {
  runtime: DocumentRuntimePort
  store: DocumentStorePort
}

/**
 * THE authority entrypoint for semantic mutations (spec §8.2). Validate the command (well-formed +
 * version not stale), apply it through the runtime as one atomic action, append the produced update
 * to the op-log, and return the deterministic {@link CommandResult} (+ an audit record upstream).
 * `web-import`, AI/server actions, and sensitive-field edits flow through here — never through the
 * raw op-log writer.
 *
 * SKELETON: throws `not implemented`.
 */
export type ApplyDocumentCommandUseCase = (command: DocumentCommand) => Promise<CommandResult>

export function createApplyDocumentCommandUseCase(
  _deps: ApplyDocumentCommandDeps,
): ApplyDocumentCommandUseCase {
  return () => {
    throw new Error('applyDocumentCommand: not implemented')
  }
}
