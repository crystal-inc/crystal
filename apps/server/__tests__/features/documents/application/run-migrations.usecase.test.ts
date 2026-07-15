import { describe, expect, it, vi } from 'vitest'
import { createRunMigrationsUseCase } from '@/features/documents/application/run-migrations.usecase'
import { createDocumentProtocolAdapter } from '@/features/documents/adapters/outbound/document-protocol.adapter'
import {
  DocumentSchemaVersionError,
  MigrationFailedError,
} from '@/features/documents/domain/document.errors'
import type { DocumentMigration } from '@/features/documents/domain/ports/document-protocol.port'
import type { DocumentSnapshot } from '@/features/documents/domain/document.types'

function snapshot(documentSchemaVersion = 1, protocolVersion = 1): DocumentSnapshot {
  return {
    documentId: 'document-1' as never,
    state: new Uint8Array([documentSchemaVersion, protocolVersion]),
    serverSeq: 4,
    version: {
      documentSchemaVersion,
      protocolVersion,
      appVersion: 'test',
      updateSource: 'edit',
    },
    createdAt: 1,
  }
}

describe('run migrations use case', () => {
  it('returns a current snapshot by identity without running a migration', async () => {
    const current = snapshot()
    const run = createRunMigrationsUseCase({ protocol: createDocumentProtocolAdapter() })

    await expect(run(current)).resolves.toBe(current)
  })

  it('runs the registered deterministic chain to the current format', async () => {
    const migrate = vi.fn(async (input: DocumentSnapshot): Promise<DocumentSnapshot> => ({
      ...input,
      state: new Uint8Array([1, 1]),
      version: {
        ...input.version,
        documentSchemaVersion: 1,
        protocolVersion: 1,
        updateSource: 'migration',
      },
    }))
    const migration: DocumentMigration = {
      from: { documentSchemaVersion: 0, protocolVersion: 1 },
      to: { documentSchemaVersion: 1, protocolVersion: 1 },
      migrate,
    }
    const previous = snapshot(0, 1)
    const run = createRunMigrationsUseCase({
      protocol: createDocumentProtocolAdapter({ migrations: [migration] }),
    })

    const result = await run(previous)

    expect(migrate).toHaveBeenCalledWith(previous)
    expect(result.version).toMatchObject({
      documentSchemaVersion: 1,
      protocolVersion: 1,
      updateSource: 'migration',
    })
  })

  it('rejects an unsupported format without rewriting the snapshot', async () => {
    const unsupported = snapshot(0, 1)
    const originalState = unsupported.state.slice()
    const run = createRunMigrationsUseCase({ protocol: createDocumentProtocolAdapter() })

    await expect(run(unsupported)).rejects.toBeInstanceOf(DocumentSchemaVersionError)
    expect(unsupported.state).toEqual(originalState)
    expect(unsupported.version.documentSchemaVersion).toBe(0)
  })

  it('fails closed when a migration violates its declared output version', async () => {
    const migration: DocumentMigration = {
      from: { documentSchemaVersion: 0, protocolVersion: 1 },
      to: { documentSchemaVersion: 1, protocolVersion: 1 },
      migrate: async (input) => input,
    }
    const run = createRunMigrationsUseCase({
      protocol: createDocumentProtocolAdapter({ migrations: [migration] }),
    })

    await expect(run(snapshot(0, 1))).rejects.toBeInstanceOf(MigrationFailedError)
  })
})
