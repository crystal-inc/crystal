import type { GenerateDevDesignResult } from '@repo/api-contracts'
import {
  createCandidateImmutableResourceContext,
  parseCandidateOperations,
  type CandidateImmutableResourceContext,
  type CandidateOperation,
} from '@repo/workspace'

export interface ParsedDevDesignPayload {
  readonly candidateId: string
  readonly rootIds: readonly string[]
  readonly operations: readonly CandidateOperation[]
  readonly resources: CandidateImmutableResourceContext
}

export function parseDevDesignPayload(
  response: GenerateDevDesignResult,
): ParsedDevDesignPayload {
  const operations = parseCandidateOperations(response.operations)
  const resources = createCandidateImmutableResourceContext({
    snapshot: response.snapshot,
    resources: response.resources,
  })
  const rootIds = [...response.rootIds]
  if (rootIds.length === 0 || new Set(rootIds).size !== rootIds.length) {
    throw new Error('Generated design must contain unique roots')
  }
  const topLevelCreatedIds = new Set(
    operations.flatMap((operation) =>
      operation.kind === 'insertNode' && operation.node.parentId === null
        ? [operation.node.id]
        : [],
    ),
  )
  if (rootIds.some((rootId) => !topLevelCreatedIds.has(rootId))) {
    throw new Error('Generated design roots must be created by the batch')
  }
  return Object.freeze({
    candidateId: response.candidateId,
    rootIds: Object.freeze(rootIds),
    operations,
    resources,
  })
}
