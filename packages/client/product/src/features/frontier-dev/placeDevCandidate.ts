import {
  parseCandidateOperations,
  type CandidateOperation,
  type WorkspacePage,
} from '@repo/workspace'

const GENERATED_DESIGN_GAP = 80

type Transform = Readonly<{
  x: number
  y: number
  width: number
  height: number
  rotation: number
  flipHorizontal?: boolean
}>

function finalRootTransforms(
  operations: readonly CandidateOperation[],
  rootIds: readonly string[],
): ReadonlyMap<string, Transform> {
  const roots = new Set(rootIds)
  const transforms = new Map<string, Transform>()
  for (const operation of operations) {
    if (operation.kind === 'insertNode' && roots.has(operation.node.id)) {
      const transform = operation.node.components.transform
      if (transform !== undefined) transforms.set(operation.node.id, transform)
      continue
    }
    if (
      operation.kind === 'updateComponent' &&
      operation.patch.component === 'transform' &&
      roots.has(operation.nodeId)
    ) {
      transforms.set(operation.nodeId, operation.patch.value)
    }
  }
  if (rootIds.some((rootId) => !transforms.has(rootId))) {
    throw new Error('Generated design root is missing a final transform')
  }
  return transforms
}

function rightEdgeOfExistingRoots(page: WorkspacePage): number | null {
  let rightEdge: number | null = null
  for (const rootId of page.sceneGraph.getRootIds()) {
    const transform = page.sceneGraph.getNode(rootId)?.components.transform
    if (transform === undefined) continue
    const edge = transform.x + transform.width
    rightEdge = rightEdge === null ? edge : Math.max(rightEdge, edge)
  }
  return rightEdge
}

export function placeDevCandidate(input: {
  readonly page: WorkspacePage
  readonly operations: readonly CandidateOperation[]
  readonly rootIds: readonly string[]
}): readonly CandidateOperation[] {
  const transforms = finalRootTransforms(input.operations, input.rootIds)
  const candidateMinX = Math.min(
    ...input.rootIds.map((rootId) => transforms.get(rootId)!.x),
  )
  const existingRightEdge = rightEdgeOfExistingRoots(input.page)
  const targetX =
    existingRightEdge === null ? 0 : existingRightEdge + GENERATED_DESIGN_GAP
  const deltaX = targetX - candidateMinX
  const placementOperations = input.rootIds.map(
    (rootId): CandidateOperation => {
      const transform = transforms.get(rootId)!
      return {
        kind: 'updateComponent',
        nodeId: rootId,
        patch: {
          component: 'transform',
          value: { ...transform, x: transform.x + deltaX },
        },
      }
    },
  )
  return parseCandidateOperations([
    ...input.operations,
    ...placementOperations,
  ])
}
