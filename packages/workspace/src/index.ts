/**
 * Public barrel for `@repo/workspace`. Only types + stateful classes that
 * consumers (the client product and renderer adapter) talk to. Internal helpers
 * (transact, sceneKeys, sceneShadow, tokenShadow, tokenKeys) stay
 * package-private.
 */

// SceneGraph and its observer/transact plumbing live in `@repo/engine/scene`:
// workspace re-exports them so the existing `@repo/workspace` import
// surface stays stable for downstream consumers.
export {
  SceneGraph,
  transact,
  type NodeListener,
  type ChildrenListener,
  type StructureListener,
  type AllListener,
  type LocalOrigin,
  type LocalOriginKind,
  type NodeLifecycleHooks,
} from '@repo/engine/scene';

export type {
  WorkspaceScenePage,
  WorkspaceSceneView,
  ValueSourceWorkspace,
} from './design-document/WorkspaceSceneView';
export { createCompactNodePageLookup } from './indexes/workspaceNodePageLookup';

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
  WorkspaceCatalog,
  WorkspaceId,
  WorkspaceLocation,
  WorkspaceQuery,
  WorkspaceSummary,
  WorkspaceVisit,
  WorkspacePreviewRepository,
} from './catalog';

export {
  DEFAULT_WORKSPACE_NAME,
  createLocalWorkspaceCatalog,
  flushRetainedLocalCatalogs,
  getLocalWorkspaceCatalogBinding,
  type LocalWorkspaceCatalogBinding,
  type LocalWorkspaceCatalogOptions,
} from './catalog';
export {
  PAGE_PREVIEW_HEIGHT,
  PAGE_PREVIEW_PRESET,
  PAGE_PREVIEW_WIDTH,
  WorkspacePreviewCodecError,
  decodeWorkspacePreviewManifest,
  parseWorkspacePreviewLease,
} from './preview';
export type {
  PagePreviewPreset,
  PagePreviewReader,
  PagePreviewRecord,
  PagePreviewRepository,
  PagePreviewWriter,
  WorkspacePreviewAsset,
  WorkspacePreviewLease,
  WorkspacePreviewManifest,
  WorkspacePreviewPreset,
  WorkspacePreviewStatus,
} from './preview';

export {
  AGENT_WRITE_ORIGIN,
  WorkspaceAuthoritativeStateEmptyError,
  WorkspaceDoc,
  type HeldAction,
  type CompactWorkspaceOptions,
  type WorkspaceBinaryResourceBundle,
  type WorkspaceDocOptions,
  type WorkspaceFreshDocumentDecision,
  type WorkspaceDocumentSnapshot,
  type WorkspaceFontResource,
  type WorkspaceFontMetadata,
  type WorkspaceStoredFontResource,
  type WorkspaceImageResource,
} from './design-document/WorkspaceDoc';
export {
  parseAcquisitionDbName,
  workspaceDbName,
  WorkspacePersistenceError,
  type WorkspacePersistenceFactory,
  type WorkspacePersistenceProvider,
} from './persistence/types';
export {
  CURRENT_WORKSPACE_SCHEMA_VERSION,
  WorkspaceSchemaVersionError,
} from './design-document/workspaceSchema';
export { WorkspacePage } from './design-document/WorkspacePage';
export {
  createWorkspaceUpdateParts,
  workspaceUpdatePartsIfLarge,
  type WorkspaceUpdatePart,
  type WorkspaceUpdateParts,
} from './design-document/workspaceUpdateParts';
export { CommentStore, COMMENTS_ORIGIN } from './comments/CommentStore';
export {
  CommentValidationError,
  MAX_COMMENT_BODY_LENGTH,
  type CommentAnchor,
  type CommentAuthor,
  type CommentHandoff,
  type CommentHandoffStatus,
  type CommentMessage,
  type CommentThread,
  type CommentThreadStatus,
  type CommentValidationCode,
} from './comments/commentTypes';
export {
  configureWorkspaceBackend,
  defaultWorkspaceBackend,
  type WorkspaceBackend,
} from './design-document/workspaceBackend';
export {
  CompactLoopbackServer,
  type CompactLoopbackServerOptions,
  type CompactTransport,
  type CompactTransportLink,
} from './compact/CompactLoopback';
export {
  CompactPersistence,
  compactResourcesDbName,
  compactWorkspaceDbName,
  type CompactStoredCursor,
} from './persistence/CompactPersistence';
export {
  installWorkspaceImageStoreProvider,
  loadWorkspaceImage,
  type WorkspaceImageStore,
  type WorkspaceImageStoreProvider,
} from './design-document/workspaceImageStore';
export {
  DEFAULT_PAGE_CANVAS_COLOR,
  pagePreviewBackground,
  parsePageCanvasBackground,
  type PageCanvasBackground,
  type PageCanvasBackgroundPattern,
} from './design-document/pageCanvasBackground';
export {
  isInternalPage,
  LIBRARY_PAGE_NAME,
  LibraryPageOperationError,
  parsePageRole,
  type PageRole,
} from './design-document/pageRole';
export {
  PAGE_GROUP_COLORS,
  buildPageStripEntries,
  flattenPageStrip,
  groupMembers,
  lastRootIndex,
  nextUnusedGroupColor,
  rootSiblings,
  type PageGroupColor,
  type PageStripAnchor,
  type PageStripEntry,
  type PageStripGroup,
  type PageStripPage,
  type PageStripSibling,
} from './design-document/pageStripOrder';
export {
  consumerAddressKey,
  nodeValueSourceConsumers,
  ValueSourceIndex,
  type ConsumerAddress,
} from './indexes/ValueSourceIndex';
export {
  PropertySourceDiagnostics,
  type PropertySourceDiagnostic,
} from './indexes/PropertySourceDiagnostics';
export {
  ComponentRegistry,
  type RemovedComponentSource,
} from './indexes/ComponentRegistry';
export {
  Undo,
  UNDO_STACK_LIMIT,
  type UndoEvent,
  type UndoEventHandler,
  type UndoEventType,
  type UndoEventSource,
  type UndoStackItem,
  type HistoryAmendment,
  type HistoryReceipt,
} from './undo/Undo';
export { Persistence } from './persistence/Persistence';
export {
  deleteWorkspaceDatabaseIfUnused,
  holdWorkspaceDatabase,
  workspaceDatabaseLockName,
  type WorkspaceDatabaseDeletion,
} from './persistence/databaseLock';
export { AtomicError } from './atomic/AtomicError';
export { atomicWithBinaryResources } from './atomic/atomicWithBinaryResources';
export {
  atomicWithPreparedCandidateResources,
  WorkspaceRevisionConflictError,
} from './atomic/atomicWithPreparedCandidateResources';
export {
  WorkspaceActionRunner,
  type WorkspaceActionCommitted,
  type WorkspaceActionFailure,
  type WorkspaceActionOrigin,
  type WorkspaceActionRunnerOptions,
  type WorkspaceActionSuccess,
  type WorkspaceCommandResult,
  type WorkspaceMutationContext,
} from './mutations';
export {
  PluginDataStore,
  PluginDataSchemaError,
  CURRENT_PLUGIN_DATA_SCHEMA_VERSION,
  type PluginDataWriteResult,
} from './plugin-data/PluginDataStore';
export { atomicWithStackItemMeta } from './atomic/atomicWithStackItemMeta';
export * from './operations/candidate';
export {
  applyEditIntents,
  type ApplyEditIntentsInput,
} from './operations/applyEditIntents';
export {
  planResetInstanceTargets,
  resetInstanceTargets,
  type PlanResetInstanceTargetsInput,
  type ResetInstanceTargetRequest,
  type ResetInstanceTargetUpdate,
  type ResetInstanceTargetsPlan,
} from './operations/resetInstanceTargets';
export { resolveSetInstancePropertyIntent } from './operations/resolveSetInstancePropertyIntent';
export * from './snapshots';
export { areValueSourcesMaterialized } from './operations/values/areValueSourcesMaterialized';
export {
  createToken,
  propagateValueSources,
  propagateAllValueSources,
  captureValueSourceResolutions,
  propagateChangedValueSources,
  consumersInTokenThemeScope,
  DeclaredValueSourcesRejectedError,
  type DeclaredValueSourceRefusal,
  COMPONENT_SOURCE_COMPONENTS,
  writesComponentSource,
  componentSourceScopeRoots,
  componentSourceWritesOfPlans,
  componentSetLookup,
  type ComponentSetLookup,
  settleComponentSourceScope,
  settleComponentSourceWrites,
  type ComponentSourceWrite,
  reconcileValueSources,
  reconcileValueSourcesInSlices,
  type ValueSourceInvalidation,
  setPropertySource,
  setPropertySources,
  collectNearestTokenThemeOverrides,
  getNodeAwareResolutionSnapshot,
  toPropertySourceTokenSnapshot,
  renameTokenWithConsumers,
  renameTokensWithConsumersBatch,
  type CreateTokenFailure,
  type CreateTokenInput,
  type CreateTokenResult,
  type TokenConsumersBatchRenameInput,
  type TokenConsumersBatchRenameResult,
  type SetPropertySourceInput,
  type SetPropertySourcesInput,
  type PropertySourcesResult,
  type NodeAwareResolutionOptions,
  type ValueSourcePropagationOptions,
  type ValueSourceResolutionSnapshot,
} from './operations/values';
export * from './operations/tokenThemes';
export * from './operations/tokenSets';
export * from './operations/tokens';

export {
  planValueSourcePreviews,
  type PaintContents,
  type ValueSourcePreviewOptions,
} from './operations/values/planValueSourcePreviews';
export {
  COMPACT_META_ID,
  compactFromWorkspaceDoc,
  CompactConversionError,
  type CompactConversion,
  type CompactConversionDiagnostic,
} from './compact/compactFromWorkspace';

export {
  parseWorkspaceRef,
  workspaceRefKey,
  type WorkspaceRef,
  type WorkspaceOrigin,
} from './design-document/WorkspaceRef';

export { mergeHooks } from './design-document/WorkspacePages';

export {
  createSceneOverrideImageLookup,
  instanceOverrideImageUses,
} from './resources/imageReferences';
