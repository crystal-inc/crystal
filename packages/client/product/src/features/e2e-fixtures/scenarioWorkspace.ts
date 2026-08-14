import {
  hasComponent,
  textFragmentToPmJson,
  type BaseNode,
} from "@repo/engine/nodes";
import type {
  WorkspaceDoc,
  WorkspaceMutationContext,
} from "@repo/workspace";
import type { SceneGraphLike } from "@repo/engine/scene";
import type { E2EScenarioEntry } from "./scenarioCatalog";

export interface RebuiltE2EScenario {
  readonly pageIds: ReadonlyMap<string, string>;
  readonly activePageId: string;
  readonly sceneFingerprints: ReadonlyMap<string, string>;
}

function serializeNode(node: BaseNode): unknown {
  const components: Record<string, unknown> = { ...node.components };
  if (hasComponent(node, "text")) {
    components.text = {
      ...node.components.text,
      doc: textFragmentToPmJson(node.components.text.doc),
    };
  }
  return {
    id: node.id,
    type: node.type,
    name: node.name,
    parentId: node.parentId,
    components,
  };
}

export function sceneFingerprint(graph: SceneGraphLike): string {
  const publicNames = new Set<string>();
  for (const node of graph.getAllNodes().values()) {
    if (publicNames.has(node.name)) {
      throw new Error(
        `E2E scenarios require a unique public node name; duplicate ${JSON.stringify(node.name)}`,
      );
    }
    publicNames.add(node.name);
  }
  return JSON.stringify(
    [...graph.getAllNodes().values()]
      .map(serializeNode)
      .sort((left, right) =>
        JSON.stringify(left).localeCompare(JSON.stringify(right)),
      ),
  );
}

function reconcilePages(
  doc: WorkspaceDoc,
  entry: E2EScenarioEntry,
): ReadonlyMap<string, string> {
  const existing = [...doc.getPages()];
  const pageIds = new Map<string, string>();

  for (const [index, definition] of entry.pages.entries()) {
    const current = existing[index];
    const pageId = current?.id ?? doc.addPage(definition.name);
    if (doc.getPage(pageId)?.name !== definition.name) {
      doc.renamePage(pageId, definition.name);
    }
    pageIds.set(definition.key, pageId);
  }

  for (const extra of existing.slice(entry.pages.length)) {
    doc.removePage(extra.id);
  }
  doc.reorderPages([...pageIds.values()]);
  return pageIds;
}

function clearVariables(mutation: WorkspaceMutationContext): void {
  const variables = mutation.variables();
  for (const setId of [...variables.getSets().keys()]) {
    variables.removeSet(setId);
  }
}

export function rebuildE2EScenario(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  entry: E2EScenarioEntry,
): RebuiltE2EScenario {
  const pageIds = reconcilePages(doc, entry);
  const pages = new Map<string, SceneGraphLike>();

  for (const definition of entry.pages) {
    const pageId = pageIds.get(definition.key);
    if (!pageId) {
      throw new Error(
        `E2E scenario ${JSON.stringify(entry.id)} omitted page ${JSON.stringify(definition.key)}`,
      );
    }
    const scene = mutation.scene(pageId);
    for (const rootId of scene.getRootIds()) scene.removeNode(rootId);
    pages.set(definition.key, scene);
  }

  clearVariables(mutation);
  entry.build({ pages, variables: mutation.variables() });

  const activePageId = pageIds.get(entry.activePageKey);
  if (!activePageId) {
    throw new Error(
      `E2E scenario ${JSON.stringify(entry.id)} has an unknown active page`,
    );
  }
  return {
    pageIds,
    activePageId,
    sceneFingerprints: new Map(
      [...pages].map(([key, graph]) => [key, sceneFingerprint(graph)]),
    ),
  };
}
