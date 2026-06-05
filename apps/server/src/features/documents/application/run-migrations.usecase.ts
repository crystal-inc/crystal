import type { DocumentSnapshot } from '../domain/document.types'
import type { DocumentProtocolPort } from '../domain/ports/document-protocol.port'

export interface RunMigrationsDeps {
  protocol: DocumentProtocolPort
}

/**
 * Run snapshot-version → current migrations on load (spec §8.6). Deterministic; never runs ad-hoc in
 * a route handler — it lives here and delegates to `document-protocol`. Throws `MigrationFailedError`
 * (upstream) when a snapshot is below the supported floor or a migration step fails.
 *
 * SKELETON: throws `not implemented`.
 */
export type RunMigrationsUseCase = (snapshot: DocumentSnapshot) => Promise<DocumentSnapshot>

export function createRunMigrationsUseCase(_deps: RunMigrationsDeps): RunMigrationsUseCase {
  return () => {
    throw new Error('runMigrations: not implemented')
  }
}
