export {
  catalogHoldsDocument,
  RequireWorkspaceCatalog,
  useOptionalWorkspaceCatalog,
  WorkspaceCatalogContext,
  workspaceReferenceForCatalog,
  useWorkspaceCatalog,
  useWorkspaceCatalogState,
  type WorkspaceCatalogContextValue,
  type WorkspaceCatalogState,
} from './context/WorkspaceCatalogContext';
export { WorkspaceCatalogProvider } from './context/WorkspaceCatalogProvider';
export { WorkspaceVisitRecorder } from './lifecycle/WorkspaceVisitRecorder';
export { StoredPagePreviewRemoval } from './lifecycle/StoredPagePreviewRemoval';
export { createHostedCatalogTransport } from './hostedCatalogTransport';
export {
  collectionQuery,
  currentTeamQuery,
  projectsQuery,
  teamsQuery,
} from './queries/catalogQueries';
export { useCurrentTeam } from './queries/useCurrentTeam';
export { useProjects } from './queries/useProjects';
export { useRecentWorkspaces } from './queries/useRecentWorkspaces';
export {
  useWorkspaceCollection,
  useWorkspaceCollections,
} from './queries/useWorkspaceCollection';
export { useWorkspaceSummary } from './queries/useWorkspaceSummary';
export { useTabWorkspaceOptions } from './queries/useTabWorkspaceOptions';
export { useCreateProjectMutation } from './mutations/useCreateProjectMutation';
export { useCreateWorkspaceMutation } from './mutations/useCreateWorkspaceMutation';
export { useMoveWorkspaceMutation } from './mutations/useMoveWorkspaceMutation';
export { useRenameWorkspaceInPlace } from './mutations/useRenameWorkspaceInPlace';
export { useRenameWorkspaceMutation } from './mutations/useRenameWorkspaceMutation';
export { useTrashWorkspaceMutation } from './mutations/useTrashWorkspaceMutation';
export { useHostedCatalogCommands } from './mutations/useHostedCatalogCommands';
export {
  createProject,
  type CreateProjectOptions,
} from './application/createProject';
export {
  createWorkspace,
  type CreateWorkspaceOptions,
} from './application/createWorkspace';
export {
  registerImportedWorkspace,
  type RegisterImportedWorkspaceOptions,
} from './application/registerImportedWorkspace';
export {
  type ResourceOrigin,
  createResourceLinkContext,
  createResourceOriginTransport,
  hostedWorkspaceCacheKey,
  parseResourceLink,
} from './resourceLinkContext';
export {
  type HostedCatalogRuntime,
  createHostedCatalogApi,
  openHostedWorkspaceCatalog,
  subscribeHostedCatalogEvents,
} from './hostedCatalogApi';
export {
  type HostedCatalogScope,
  createHostedCatalogScope,
} from './hostedCatalogTransport';
export { CommittedWorkspaceRecovery } from './ui/CommittedWorkspaceRecovery';
export {
  type CommittedWorkspace,
  CommittedWorkspaceError,
} from './application/registerImportedWorkspace';
export { useWorkspaceCatalogResourceQuery } from './queries/useWorkspaceCatalogResourceQuery';
export { useWorkspaceCatalogResourceCache } from './queries/useWorkspaceCatalogResourceCache';
export { collectResourcePages } from './application/collectResourcePages';
export { collectCatalogWorkspaces } from './application/collectCatalogWorkspaces';

export { useWorkspaceImport } from './mutations/useWorkspaceImport';

export { useCatalogNavigation } from './context/useCatalogNavigation';

export { recordDocumentCacheOwner } from './documentCaches/documentCacheRegistry';
export { StaleDocumentCacheCollection } from './documentCaches/StaleDocumentCacheCollection';
