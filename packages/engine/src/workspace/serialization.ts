import { Workspace, type WorkspacePage } from './Workspace';
import type { SerializedWorkspace, SerializedPage, WorkspaceSettings } from './types';
import { DEFAULT_CANVAS_BACKGROUND } from './defaults';
import { serializeSnapshot, deserializeSnapshot, deserializePageFromLegacy, type SerializedSceneSnapshot } from '../scene/serialization';
import { serializeVariableStore, deserializeVariableStore } from '../variables/serialization';

/**
 * Serialize a Workspace into its storage representations.
 * Returns the workspace metadata and an array of page objects ready for storage.
 */
export function serializeWorkspace(workspace: Workspace): {
  workspace: SerializedWorkspace;
  pages: SerializedPage[];
} {
  const pages = workspace.getPages();

  const serializedPages: SerializedPage[] = pages.map((page) => ({
    id: page.id,
    workspaceId: workspace.id,
    name: page.name,
    scene: serializeSnapshot(page.graph.snapshot()),
    viewport: { ...page.viewport },
  }));

  const serializedWorkspace: SerializedWorkspace = {
    id: workspace.id,
    name: workspace.name,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
    activePageId: workspace.getActivePageId(),
    pageIds: pages.map((p) => p.id),
    settings: { ...workspace.settings, canvasBackground: { ...workspace.settings.canvasBackground } },
    variables: serializeVariableStore(workspace.variableStore),
  };

  return { workspace: serializedWorkspace, pages: serializedPages };
}

/**
 * Hydrate a Workspace from serialized data.
 * Handles legacy format where canvasBackground is at top level.
 */
export function hydrateWorkspace(
  data: SerializedWorkspace,
  pages: SerializedPage[],
): Workspace {
  // Handle legacy canvasBackground at top level
  const settings: WorkspaceSettings = data.settings ?? {
    canvasBackground: data.canvasBackground ?? DEFAULT_CANVAS_BACKGROUND,
  };

  const workspace = new Workspace({
    id: data.id,
    name: data.name,
    settings,
  });

  // Overwrite timestamps
  (workspace as any).createdAt = data.createdAt;
  workspace.updatedAt = data.updatedAt;

  // Build the actual pages — replace the default page
  const pageMap = new Map(pages.map((p) => [p.id, p]));
  const hydratedPages: WorkspacePage[] = [];

  for (const pageId of data.pageIds) {
    const pageData = pageMap.get(pageId);
    if (!pageData) continue;

    const page = workspace.createPageInternal(pageId, pageData.name);
    const snapshot = deserializeSnapshot(pageData.scene);
    page.graph.restore(snapshot);
    page.viewport = { ...pageData.viewport };

    hydratedPages.push(page);
  }

  // Replace internal state
  const w = workspace as any;
  w.pages = hydratedPages;
  w.activePageId = data.activePageId;

  // Restore variables if present
  if (data.variables) {
    const restoredStore = deserializeVariableStore(data.variables);
    workspace.variableStore.restore(restoredStore.snapshot());
  }

  // Rebuild indexes after hydration (restore doesn't fire hooks)
  workspace.rebuildIndexes();

  return workspace;
}

/**
 * Hydrate a Workspace from a legacy multi-page SceneGraph snapshot.
 * Used when loading old format data where all pages were in one snapshot.
 */
export function hydrateWorkspaceFromLegacy(
  legacySnapshot: SerializedSceneSnapshot,
  workspaceId?: string,
  workspaceName?: string,
): Workspace {
  const workspace = new Workspace({
    id: workspaceId,
    name: workspaceName,
  });

  const w = workspace as any;

  if (legacySnapshot.pages && legacySnapshot.pageChildren && legacySnapshot.activePageId) {
    // Multi-page legacy format
    const hydratedPages: WorkspacePage[] = legacySnapshot.pages.map((legacyPage) => {
      const pageSnapshot = deserializePageFromLegacy(legacySnapshot, legacyPage.id);
      const page = workspace.createPageInternal(legacyPage.id, legacyPage.name);
      if (pageSnapshot) {
        page.graph.restore(pageSnapshot);
      }
      return page;
    });

    w.pages = hydratedPages;
    w.activePageId = legacySnapshot.activePageId;
  } else {
    // Single-page legacy format (rootIds or flat nodes)
    const snapshot = deserializeSnapshot(legacySnapshot);
    const defaultPage = w.pages[0] as WorkspacePage;
    defaultPage.graph.restore(snapshot);
  }

  workspace.rebuildIndexes();
  return workspace;
}
