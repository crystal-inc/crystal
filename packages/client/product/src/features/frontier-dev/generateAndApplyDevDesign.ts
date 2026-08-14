import type {
  GenerateDevDesignRequest,
  GenerateDevDesignResult,
} from '@repo/api-contracts'
import { nodeSceneTargets } from '@repo/engine/scene'
import {
  applyCandidateOperations,
  type WorkspaceDoc,
  type WorkspacePage,
} from '@repo/workspace'
import { focusNodes } from '@/features/editor/core/operations/interactive/focusNodes'
import { useActivePageStore } from '@/features/editor/core/stores/activePage'
import { useSelectionStore } from '@/features/editor/core/stores/selection'
import { visiblePages } from '@/features/workspace-surface/savedSamples'
import { apiClient } from '@/shared/api/client'
import { parseDevDesignPayload } from './parseDevDesignPayload'
import { placeDevCandidate } from './placeDevCandidate'

export interface GenerateAndApplyDevDesignDependencies {
  readonly generate: (
    request: GenerateDevDesignRequest,
  ) => Promise<GenerateDevDesignResult>
  readonly select: (rootIds: readonly string[]) => void
  readonly focus: (rootIds: readonly string[]) => void
}

const DEFAULT_DEPENDENCIES: GenerateAndApplyDevDesignDependencies = {
  generate: (request) => apiClient.frontierDev.generateDesign(request),
  select: (rootIds) =>
    useSelectionStore.getState().setSelection(nodeSceneTargets(rootIds)),
  focus: focusNodes,
}

function activePage(doc: WorkspaceDoc): WorkspacePage {
  const activePageId = useActivePageStore.getState().activePageId
  const selectedPage = activePageId ? doc.getPage(activePageId) : undefined
  const page = selectedPage ?? visiblePages(doc)[0]
  if (page === undefined) throw new Error('No editable page is available')
  return page
}

function installBinaryResources(
  doc: WorkspaceDoc,
  resources: ReturnType<typeof parseDevDesignPayload>['resources'],
): void {
  const bundle = resources.resources
  if (
    bundle.variableSets.length > 0 ||
    bundle.variableModes.length > 0 ||
    bundle.variableCollections.length > 0 ||
    bundle.activeVariableModes.length > 0
  ) {
    throw new Error('The development harness does not support generated variables')
  }
  for (const font of bundle.fonts) {
    doc.addFont({
      id: font.id,
      family: font.family,
      weight: font.weight,
      italic: font.style === 'italic',
      bytes: Uint8Array.from(font.bytes),
    })
  }
  for (const image of bundle.images) {
    doc.addImage(image.id, Uint8Array.from(image.bytes))
  }
}

export async function generateAndApplyDevDesign(
  doc: WorkspaceDoc,
  prompt: string,
  dependencies: GenerateAndApplyDevDesignDependencies = DEFAULT_DEPENDENCIES,
): Promise<readonly string[]> {
  const page = activePage(doc)
  const response = await dependencies.generate({ prompt })
  const parsed = parseDevDesignPayload(response)
  const operations = placeDevCandidate({
    page,
    operations: parsed.operations,
    rootIds: parsed.rootIds,
  })
  installBinaryResources(doc, parsed.resources)
  const applied = await applyCandidateOperations({
    workspace: doc,
    page,
    operations,
    resources: parsed.resources,
  })
  if (!applied.ok) {
    throw new Error(
      applied.diagnostics[0]?.message ?? 'Generated design could not be applied',
    )
  }
  try {
    dependencies.select(applied.rootIds)
    dependencies.focus(applied.rootIds)
  } catch (error) {
    console.warn('Generated design was applied but could not be focused', error)
  }
  return applied.rootIds
}
