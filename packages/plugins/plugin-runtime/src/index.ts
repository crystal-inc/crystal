export { parsePluginPackage } from './package/archive';
export { sha256Hex } from './package/digest';
export { parsePluginManifest } from './package/manifest';
export { DEFAULT_PLUGIN_PACKAGE_LIMITS } from './package/types';
export type {
  PluginDialect,
  PluginEntrypoint,
  PluginIntegrity,
  PluginManifest,
  PluginNetworkPolicy,
  PluginPackageError,
  PluginPackageLimits,
  PluginPackageResult,
  ValidatedPluginArtifact,
} from './package/types';
export { PluginLifecycle } from './install/PluginLifecycle';
export { PLUGIN_CATALOG_VERSION } from './install/PluginArtifactStore';
export type {
  InstalledPluginArtifact,
  PluginArtifactStore,
  PluginArtifactStoreError,
  PluginArtifactStoreResult,
  PluginInstallProvenance,
  PluginTrust,
} from './install/PluginArtifactStore';
export { installPlugin } from './install/installPlugin';
export type {
  InstallPluginError,
  InstallPluginInput,
  InstallPluginResult,
  PluginInstallConfirmation,
  PluginInstallSource,
} from './install/installPlugin';
export {
  PERMISSION_REGISTRY,
  authorizeRpcMethod,
  isPermissionName,
  permissionForRpcMethod,
  validatePermissionRegistry,
} from './permissions/permissionRegistry';
export { PERMISSION_NAMES } from './permissions/types';
export type {
  PermissionDenialReason,
  PermissionDescriptor,
  PermissionName,
  PermissionPrompt,
  PermissionScope,
  RpcAuthorizationInput,
  RpcAuthorizationResult,
} from './permissions/types';
