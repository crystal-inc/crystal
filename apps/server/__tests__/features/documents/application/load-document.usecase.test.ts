import { describe, expect, it, vi } from 'vitest'
import { createLoadDocumentUseCase } from '@/features/documents/application/load-document.usecase'
import { createDocumentProtocolAdapter } from '@/features/documents/adapters/outbound/document-protocol.adapter'
import { DocumentNotFoundError, DocumentSchemaVersionError } from '@/features/documents/domain/document.errors'
import type { DocumentSnapshot, DocumentUpdate } from '@/features/documents/domain/document.types'

const documentId = 'document-1' as never

function snapshot(schemaVersion: unknown = 1): DocumentSnapshot {
  return {
    documentId,
    state: new Uint8Array([1]),
    serverSeq: 4,
    version: {
      schemaVersion,
      appVersion: 'test',
      updateSource: 'edit',
    } as DocumentSnapshot['version'],
    createdAt: 1,
  }
}

function makeDeps(latest: DocumentSnapshot | null) {
  const trailing = [{ update: new Uint8Array([2]) }] as DocumentUpdate[]
  return {
    trailing,
    deps: {
      snapshots: {
        put: vi.fn(),
        readLatest: vi.fn(async () => latest),
        readAt: vi.fn(),
        list: vi.fn(),
        pruneKeepingLast: vi.fn(),
      },
      store: {
        exists: vi.fn(),
        createDocument: vi.fn(),
        append: vi.fn(),
        readUpdatesSince: vi.fn(async () => trailing),
        latestSeq: vi.fn(),
        compactUpTo: vi.fn(),
      },
      protocol: createDocumentProtocolAdapter(),
      runtime: {
        open: vi.fn(),
        applyCommand: vi.fn(),
        applyUpdate: vi.fn(),
        encodeStateVector: vi.fn(),
        computeDiff: vi.fn(),
        createSnapshot: vi.fn(),
        loadSnapshot: vi.fn(async () => undefined),
        close: vi.fn(),
      },
    },
  }
}

describe('load document use case', () => {
  it('validates the snapshot before reading or loading trailing updates', async () => {
    const { deps } = makeDeps(snapshot(99))
    const load = createLoadDocumentUseCase(deps)

    await expect(load(documentId)).rejects.toBeInstanceOf(DocumentSchemaVersionError)
    expect(deps.store.readUpdatesSince).not.toHaveBeenCalled()
    expect(deps.runtime.loadSnapshot).not.toHaveBeenCalled()
  })

  it('loads the canonical snapshot and its ordered trailing updates', async () => {
    const current = snapshot()
    const { deps, trailing } = makeDeps(current)
    const load = createLoadDocumentUseCase(deps)

    await expect(load(documentId)).resolves.toBe(current)
    expect(deps.store.readUpdatesSince).toHaveBeenCalledWith(documentId, current.serverSeq)
    expect(deps.runtime.loadSnapshot).toHaveBeenCalledWith(
      current,
      trailing.map(({ update }) => update),
    )
  })

  it('reports a typed failure when no snapshot exists', async () => {
    const { deps } = makeDeps(null)
    const load = createLoadDocumentUseCase(deps)

    await expect(load(documentId)).rejects.toBeInstanceOf(DocumentNotFoundError)
  })
})
