import { asValue, createContainer } from 'awilix'
import { describe, expect, it } from 'vitest'
import { createLogger } from '@/shared/observability/logger'
import { parseConfig } from '@/shared/config/env'
import { registerDocumentsModule } from '@/features/documents/documents.module'
import type { ApplyDocumentCommandUseCase } from '@/features/documents/application/apply-document-command.usecase'
import type { DocumentProtocolPort } from '@/features/documents/domain/ports/document-protocol.port'
import { DocumentSchemaVersionError } from '@/features/documents/domain/document.errors'
import type { DocumentSnapshot } from '@/features/documents/domain/document.types'

const TEST_ENV = {
  NODE_ENV: 'test',
}

/**
 * The documents module is a SKELETON: registration wires the keys, but every resolved
 * adapter/use-case method throws `not implemented`. These tests assert the wiring is resolvable +
 * inert.
 */
describe('documents module (skeleton)', () => {
  function compose() {
    const config = parseConfig(TEST_ENV)
    const container = createContainer()
    container.register({
      config: asValue(config),
      logger: asValue(createLogger(config.logLevel)),
    })
    registerDocumentsModule(container)
    return container.createScope()
  }

  it('registers all use-case + adapter keys (resolvable)', () => {
    const scope = compose()
    for (const key of [
      'documentRuntime',
      'documentStore',
      'snapshotStore',
      'documentProtocol',
      'applyDocumentCommandUseCase',
      'applyDocumentUpdateUseCase',
      'loadDocumentUseCase',
      'createSnapshotUseCase',
      'listVersionsUseCase',
      'runMigrationsUseCase',
    ]) {
      expect(() => scope.resolve(key)).not.toThrow()
    }
  })

  it('resolved use-cases are inert stubs (throw not implemented)', () => {
    const scope = compose()
    const applyCommand = scope.resolve<ApplyDocumentCommandUseCase>('applyDocumentCommandUseCase')
    expect(() =>
      applyCommand({
        kind: 'deleteNode',
        commandId: 'c' as never,
        documentId: 'd' as never,
        actorId: 'a' as never,
        baseServerSeq: 0,
        nodeIds: [],
      }),
    ).toThrow('applyDocumentCommand: not implemented')
  })

  it('document protocol exposes the current format and rejects unregistered versions', async () => {
    const protocol = compose().resolve<DocumentProtocolPort>('documentProtocol')
    expect(protocol.currentVersion()).toEqual({
      documentSchemaVersion: 1,
      protocolVersion: 1,
    })
    const current = {
      documentId: 'document' as never,
      state: new Uint8Array(),
      serverSeq: 0,
      version: {
        documentSchemaVersion: 1,
        protocolVersion: 1,
        appVersion: 'test',
        updateSource: 'edit',
      },
      createdAt: 0,
    } satisfies DocumentSnapshot
    await expect(protocol.migrateToCurrent(current)).resolves.toBe(current)
    await expect(
      protocol.migrateToCurrent({
        ...current,
        version: { ...current.version, documentSchemaVersion: 2 },
      }),
    ).rejects.toBeInstanceOf(DocumentSchemaVersionError)
  })
})
