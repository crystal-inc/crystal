import type { DocumentSnapshot } from '../domain/document.types'
import type { DocumentProtocolPort } from '../domain/ports/document-protocol.port'

export interface RunMigrationsDeps {
  protocol: DocumentProtocolPort
}

/** Runs the document-protocol chain before any snapshot reaches the runtime. */
export type RunMigrationsUseCase = (snapshot: DocumentSnapshot) => Promise<DocumentSnapshot>

export function createRunMigrationsUseCase(deps: RunMigrationsDeps): RunMigrationsUseCase {
  return (snapshot) => deps.protocol.migrateToCurrent(snapshot)
}
