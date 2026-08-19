export { buildUniversalPlugin } from './buildUniversalPlugin';
export type {
  BuildUniversalPluginInput,
  UniversalPluginBuildReport,
  UniversalPluginBuildTarget,
} from './buildUniversalPlugin';
export { isLocalOrDevelopmentPattern, requiresNetworkReasoning } from './figmaNetworkAccess';
export { projectHostManifest } from './manifestProjection';
export type {
  BuildHost,
  FigmaDistributionProfile,
  FigmaDocumentAccess,
  FigmaPluginIdStatus,
  FigmaProjectionOptions,
  HostManifestProjection,
  HostManifestProjectionOptions,
  HostManifestProjectionReport,
  ManifestProjectionLoss,
  PermissionProjection,
} from './manifestProjection';
