/**
 * Public barrel for `@repo/workspace`. Only types + stateful classes that
 * consumers (the client product and renderer adapter) talk to. Internal helpers
 * (transact, sceneKeys, sceneShadow, tokenShadow, tokenKeys) stay
 * package-private.
 */

// SceneGraph and its observer/transact plumbing live in `@repo/engine/scene`
// — workspace re-exports them so the existing `@repo/workspace` import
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
  CreateProjectInput,
  CreateWorkspaceInput,
  DraftWorkspaceLocation,
  DraftWorkspaceQuery,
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
  type LocalWorkspaceCatalogOptions,
} from './catalog';
export {
  WorkspacePreviewCodecError,
  decodeWorkspacePreviewManifest,
  parseWorkspacePreviewLease,
} from './preview';
export type {
  WorkspacePreviewAsset,
  WorkspacePreviewLease,
  WorkspacePreviewManifest,
  WorkspacePreviewPreset,
  WorkspacePreviewStatus,
} from './preview';

export {
  WorkspaceDoc,
  type WorkspaceBinaryResourceBundle,
  type WorkspaceDocOptions,
  type WorkspaceDocumentSnapshot,
  type WorkspaceFontResource,
  type WorkspaceImageResource,
} from './doc/WorkspaceDoc';
export {
  workspaceDbName,
  WorkspacePersistenceError,
  type WorkspacePersistenceFactory,
  type WorkspacePersistenceProvider,
} from './persistence/types';
export {
  CURRENT_WORKSPACE_SCHEMA_VERSION,
  WorkspaceSchemaVersionError,
} from './doc/workspaceSchema';
export {
  canvasSyncRecordsFor,
  type CanvasSyncRecordStore,
} from './doc/canvasSyncRecords';
export { WorkspacePage } from './doc/WorkspacePage';
/**
 * The `meta` map and the two keys naming the workspace itself.
 *
 * `workspaceRoots.ts` calls itself "the single source of truth for their names",
 * which only holds if a reader outside this package can reach them. Anything
 * that reads the document's own identity — as opposed to the id it was OPENED
 * under, which is `WorkspaceDoc.id` — needs these rather than three string
 * literals.
 */
export { META, META_WORKSPACE_ID, META_WORKSPACE_NAME } from './doc/workspaceRoots';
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
} from './doc/pageStripOrder';
export {
  consumerAddressKey,
  ValueSourceIndex,
  type ConsumerAddress,
} from './indexes/ValueSourceIndex';
export {
  PropertySourceDiagnostics,
  type PropertySourceDiagnostic,
} from './indexes/PropertySourceDiagnostics';
export { ComponentRegistry } from './indexes/ComponentRegistry';
export {
  Undo,
  UNDO_STACK_LIMIT,
  type UndoEvent,
  type UndoEventHandler,
  type UndoEventType,
  type UndoStackItem,
  type HistoryAmendment,
  type HistoryReceipt,
} from './undo/Undo';
export { Persistence } from './persistence/Persistence';
export { AtomicError } from './atomic/AtomicError';
export { atomicWithBinaryResources } from './atomic/atomicWithBinaryResources';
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
export {
  createToken,
  propagateValueSources,
  propagateAllValueSources,
  setPropertySource,
  getNodeAwareResolutionSnapshot,
  renameTokenWithConsumers,
  renameTokensWithConsumersBatch,
  type CreateTokenFailure,
  type CreateTokenInput,
  type CreateTokenResult,
  type TokenConsumersBatchRenameInput,
  type TokenConsumersBatchRenameResult,
  type SetPropertySourceInput,
  type NodeAwareResolutionOptions,
} from './operations/values';
export * from './operations/tokenThemes';
export * from './operations/tokenSets';
export * from './operations/tokens';
