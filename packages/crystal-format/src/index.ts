export type * from './model/types';
export {
  visitCrystalImageSources,
  remapCrystalImageSources,
} from './model/imageSources';
export {
  parentKey,
  nodeParentKey,
  childrenOf,
  nodesInDocumentOrder,
  emptyDocument,
  userPages,
  documentPrograms,
  withNode,
  withNodes,
  withNodeValue,
  withoutNode,
  documentFingerprint,
  documentEquals,
  pagesRendering,
  restrictToPages,
  restrictToRenderScope,
  type RenderScope,
} from './model/document';
export { canonicalNumber, canonicalizeValue } from './model/numbers';
export {
  restoreShownGeometry,
  shownGeometry,
  withShownGeometry,
  type ResolvedBox,
  type ShownGeometry,
  type WroteField,
} from './model/shownGeometry';
export type { ProjectionPrecision } from './model/precision';
export { nodeProgramIds, canonicalProgramDefinition } from './model/programs';
export {
  ATTR_SPECS,
  ATTR_BY_NAME,
  SUMMARY_ATTRS,
  attrsFromComponents,
  componentsFromAttrs,
  type AttrSpec,
  type AttrDiagnostic,
} from './model/attrs';
export {
  MAX_VERBATIM_DATA_URL_CHARS,
  elideInlineData,
  elideDocumentInlineData,
  isInlineDataHandle,
  resolveInlineData,
  type InlineDataResolution,
} from './model/inlineData';
export { NODE_TAGS, tagForNode, nodeTypeForTag } from './model/tags';
export {
  parse,
  type ParseOptions,
  type ParseResult,
  type ParseDiagnostic,
  type ParseIgnored,
} from './text/parse';
export {
  print,
  printSubtree,
  printOpenTag,
  type PrintOptions,
} from './text/print';
export {
  overriddenPropertyId,
  showPropertyOverrides,
  storePropertyOverrides,
} from './text/agentDialect/propertyOverrides';
export { bindKeyAttribute } from './text/inlineReferences';
export {
  overrideTypographyFields,
  type ParseDetached,
} from './text/typographyOverrides';
export { createTextTokenContext } from './text/tokenContext';
export {
  printRichText,
  parseRichText,
  canonicalizeTextDoc,
  emptyTextDoc,
} from './text/richText';
export { type CrystalPatch, type CrystalPatchOp, opNodeId } from './diff/patch';
export {
  isWithinScope,
  writeScopeAllows,
  type ParentLookup,
  type TokenSetWriteGrant,
  type TokenWriteScope,
} from './diff/writeScope';
export { diff } from './diff/diff';
export {
  holdsOnlyPages,
  rebaseOntoFreshDocument,
} from './diff/rebaseOntoFreshDocument';
export { rebaseAlongside } from './diff/rebaseAlongside';
export { applyPatchToModel } from './diff/applyToModel';
export {
  merge3,
  type MergePolicy,
  type MergeConflict,
  type MergeResult,
} from './diff/merge3';
export type {
  CrystalWorkspace,
  CrystalWorkspacePage,
  WritableCrystalWorkspace,
} from './scene/CrystalWorkspace';
export {
  fromWorkspace,
  fromWorkspaceRenderScope,
  fromUnambiguousWorkspaceRenderScope,
  fromSceneGraph,
} from './scene/fromWorkspace';
export {
  crystalNodeFromBaseNode,
  baseNodeFromCrystalNode,
} from './scene/nodeConversion';
export { preservesPrintedNode } from './scene/preservesPrintedNode';
export { tokenSetsFromStore } from './scene/tokensConversion';
export {
  applyPatch,
  type ApplyAuthority,
  type ApplyOptions,
  type ApplyResult,
  type ApplyRejection,
} from './scene/applyPatch';
export { CrystalProjection } from './scene/CrystalProjection';
export {
  applyAssetRestore,
  recordMissingAssets,
  collectAssets,
  planAssetRestore,
  restoreAssets,
  referencedImageKeys,
  type AssetRestorePlan,
} from './scene/assets';
export {
  readWindow,
  type WindowOptions,
  type WindowResult,
} from './window/window';
export {
  pack,
  unpack,
  MAX_CONTAINER_BYTES,
  MAX_ENTRY_BYTES,
  type CrystalBundle,
  type CrystalFontAsset,
  type CrystalManifest,
  type UnpackFailure,
  type UnpackOptions,
} from './container/container';
export {
  PAGE_PREVIEW_VERSION,
  workspacePageFingerprint,
  workspacePageFingerprints,
  type PageFingerprintWorkspace,
} from './fingerprint/pageFingerprint';

export {
  bundleWorkspaceDocument,
  packWorkspaceDocument,
} from './scene/packWorkspaceDocument';
export {
  deriveAssetSize,
  type AssetSize,
  type RequestedAssetSize,
} from './assets/assetSize';
export {
  SvgAssetError,
  svgAssetNodes,
  type SvgAsset,
  type SvgAssetErrorCode,
  type SvgAssetOptions,
} from './assets/svgAsset';
