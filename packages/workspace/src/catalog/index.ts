export type { WorkspaceCatalog } from './WorkspaceCatalog';
export type { WorkspacePreviewRepository } from '../preview/types';
export { DEFAULT_WORKSPACE_NAME } from './defaults';
export {
  createLocalWorkspaceCatalog,
  type LocalWorkspaceCatalogOptions,
} from './local/createLocalWorkspaceCatalog';
export {
  CATALOG_SCHEMA_VERSION,
  CatalogCodecError,
  decodeProject,
  decodeTeam,
  decodeWorkspace,
  decodeWorkspaceLocation,
  decodeWorkspaceVisit,
  encodeProject,
  encodeTeam,
  encodeWorkspace,
  encodeWorkspaceLocation,
  encodeWorkspaceVisit,
  isWorkspaceLocationAllowed,
  selectRecentWorkspaces,
  sortRecentWorkspaces,
  type PersistedDraftWorkspace,
  type PersistedDraftWorkspaceLocation,
  type PersistedProject,
  type PersistedProjectWorkspace,
  type PersistedProjectWorkspaceLocation,
  type PersistedTeam,
  type PersistedWorkspace,
  type PersistedWorkspaceLocation,
  type PersistedWorkspaceVisit,
} from './catalogCodec';
export { WORKSPACE_CATALOG_ROOT_KEYS, workspaceVisitKey } from './catalogKeys';
export type {
  DraftWorkspaceLocation,
  DraftWorkspaceQuery,
  SharedWorkspaceQuery,
  FavoriteWorkspaceQuery,
  TeamSummary,
  CreateProjectInput,
  CreateWorkspaceInput,
  LocalIdentity,
  MoveWorkspaceInput,
  Project,
  ProjectId,
  ProjectWorkspaceLocation,
  ProjectWorkspaceQuery,
  RecentWorkspaceQuery,
  RenameWorkspaceInput,
  Team,
  TeamId,
  ThumbnailReference,
  UserId,
  Workspace,
  WorkspaceId,
  WorkspaceLocation,
  WorkspaceQuery,
  WorkspaceSummary,
  WorkspaceVisit,
} from './types';
export {
  WorkspacePreviewCodecError,
  decodeWorkspacePreviewManifest,
  parseWorkspacePreviewLease,
} from '../preview/previewCodec';
export type {
  WorkspacePreviewAsset,
  WorkspacePreviewLease,
  WorkspacePreviewManifest,
  WorkspacePreviewPreset,
  WorkspacePreviewStatus,
} from '../preview/types';

export {
  decodeHostedCatalogBootstrap,
  seedWorkspaceCatalog,
  remapWorkspaceCatalogTeams,
  type CatalogBootstrapIds,
  type CatalogTeamAlias,
  type HostedCatalogBootstrap,
} from './hostedCatalog';
export {
  HostedWorkspacePreviewRepository,
  type HostedWorkspacePreviewClient,
} from './hosted/HostedWorkspacePreviewRepository';
export {
  HostedPagePreviewRepository,
  type HostedPagePreviewClient,
} from './hosted/HostedPagePreviewRepository';

export {
  createHostedWorkspaceCatalog,
  type HostedCatalogSession,
} from './hosted/createHostedWorkspaceCatalog';

export {
  createHostedCatalogEvents,
  type HostedCatalogEventListener,
  type HostedCatalogSubscribeOptions,
  type OpenHostedCatalogEvents,
} from './hosted/createHostedCatalogEvents';

export {
  getLocalWorkspaceCatalogBinding,
  type LocalWorkspaceCatalogBinding,
} from './local/catalogBinding';

export { flushRetainedLocalCatalogs } from './local/catalogResource';
