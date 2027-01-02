export * from './types';
export type { InstanceOverridesComponent } from '../scene/componentIdentity';
export * from './aliases';
export * from './radialShape';
export * from './guards';
export * from './behavior';
export * from './nodeName';
export * from './presets';
export * from './shapeDefaults';
export * from './typeConfig';
export {
  getPropertyDefinition,
  componentFieldTarget,
  INSTANCE_LAYER_CAPABILITIES,
  isInstanceLayoutScalarOverrideProperty,
  propertyTargetKey,
  materializePropertyValueOnNode,
  resolveEditDecision,
  resolveTargetEditDecision,
  resolvePropertyAvailability,
  preparePropertyAvailability,
  sameTextBodyKey,
  textBodyKey,
} from './propertySchema/accessors';
export {
  NODE_FIELD_SCHEMA,
  NODE_PROPERTY_SCHEMA,
} from './propertySchema/schema';
export type { BindablePropertyTarget } from './propertySchema/schema';
export type {
  CollectionItemFieldTarget,
  ComponentFieldTarget,
  ComponentPropertySchema,
  ComponentPropertySchemas,
  EditCapability,
  EditDecision,
  EditTargetContext,
  NodeFieldTarget,
  PropertyAvailability,
  PropertyTarget,
  PropertySchemaDefinition,
  PropertyValue,
  ResolveEditDecisionInput,
  TextFieldTarget,
  TextFieldValues,
} from './propertySchema/types';
export { createNode, createImageNode, createInstanceNode } from './factory';
export type {
  CreateInstanceNodeInit,
  CreateNodeInit,
  CreateNodeOptions,
} from './factory';
export {
  parseFinitePoint,
  parseNodeTransformGeometry,
  parseTransformGeometry,
  type FinitePoint,
  type InsertPointTransformGeometry,
  type InvalidNodeGeometryError,
  type ParsedNodeTransformGeometry,
  type TransformGeometryResult,
} from './parseTransformGeometry';
export { setIdGenerator, generateId } from '@repo/shared';
export { roundExtent, roundTransform } from './roundTransform';
export { normalizeTransformForWrite } from './normalizeTransformForWrite';
export { cloneNode, cloneNodeSnapshot, clonePaint } from './clone';
export type { CloneMode } from './cloneMode';
export {
  parseLineHeight,
  formatLineHeight,
  parseLetterSpacing,
  formatLetterSpacing,
} from './text/unitParsers';
export { textSchema, buildMarkStyle } from './text/schema';
export { firstParagraphPos } from './text/paragraphSpacing';
export type { LineHeightValue, LetterSpacingValue } from './text/schema';
export { buildTextDocFragment } from './text/buildTextDocFragment';
export { buildTextCreationMarks } from './text/buildTextCreationMarks';
export type { TextDocParagraph, TextDocRun } from './text/buildTextDocFragment';
export { buildTextListDocFragment } from './text/buildTextListDocFragment';
export type { LineMeta } from './text/buildTextListDocFragment';
export {
  captureTextRelativeRange,
  cloneTextDocFragment,
  createStandaloneTextFragment,
  hydrateTextFragment,
  resolveTextRelativeRange,
  textFragmentToPmJson,
} from './text/textDocFragment';
export {
  captureTextRange,
  resolveTextRange,
  resolvePinnedTextRange,
  textRangeId,
  textRangeIdentity,
} from './text/textRange';
export type { TextRange } from './text/textRange';
export type {
  TextAbsoluteRange,
  TextDocJson,
  TextRelativeRange,
} from './text/textDocFragment';
export {
  toggleBold,
  toggleItalic,
  toggleUnderline,
  toggleStrike,
  setTextAlign,
} from './text/commands';
export type { ParagraphAlign, TextBodyCommandTarget } from './text/commands';
export {
  findActiveMark,
  findParagraphRangeAt,
  applyMarkToYFragment,
  applyParagraphAttrToYFragment,
  applyListKindToYFragment,
  type ListKind,
} from './text/markOps';
export {
  editDetachedTextBody,
  textBodyRevision,
  type TextBodyEditor,
  type TextBodyHandle,
} from './text/textBody';
export {
  setPlainTextOnYFragment,
  readPlainText,
  countTextBlocks,
} from './text/plainText';
export { scanTextStyles, type TextStyleSample } from './text/scanTextStyles';
export {
  scanDocFonts,
  scanDocFontUsages,
  scanTextNodeFonts,
  scanTextDocFonts,
  scanTextNodeFontUsages,
  scanNodesFontUsages,
  type UsedFont,
  type UsedFontUsage,
} from './text/scanDocFonts';
export { fontTupleKey } from './text/fontTupleKey';
export {
  parseFontStyleName,
  parseFontWeightName,
  type FontStyleName,
} from './text/fontStyleName';
export { MAX_TEXT_LINES, normalizeTextMaxLines } from './text/maxLines';
export {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  DEFAULT_TEXT_FONT_SIZE,
  TEXT_CREATION_PROPERTY_FIELD_CONFIG,
  TEXT_CREATION_PROPERTY_FIELDS,
  MIN_TEXT_FONT_SIZE,
  MAX_TEXT_FONT_SIZE,
  canonicalizeTextFontSize,
  canonicalizeTextFontWeight,
} from './text/textCreationProperties';
export type {
  TextCreationPropertyField,
  TextCreationPropertyValueSource,
  TextCreationProperties,
} from './text/textCreationProperties';
export {
  canonicalizeFrameCreationSize,
  DEFAULT_FRAME_CREATION_PROPERTIES,
  FRAME_CREATION_PROPERTY_FIELD_CONFIG,
  type FrameCreationProperties,
} from './frame/frameCreationProperties';
export {
  DEFAULT_FONT_FAMILY,
  DEFAULT_FONT_WEIGHT,
  DEFAULT_FONT_STYLE,
  DEFAULT_ITALIC,
  applyLeafFontMark,
  createDefaultLeafFontTuple,
  resolveLeafFontTuple,
} from './text/fontDefaults';
export {
  nodeImageKeys,
  nodeImageKeysOfText,
  nodeImagePaintSources,
  nodeSurfaceImageSources,
  nodeSurfaceImageUses,
  imageBodyUse,
  type ImageBodyUse,
  isLinkedImageSource,
  collectImagePaintSources,
  visitImagePaintSources,
  imageOverrideSources,
  overriddenImageSource,
  nodeImageSources,
  type NodeImageScope,
} from './imageKeys';

export {
  hasTextFillOverrides,
  identifyTextFills,
  resolveTextRunFills,
  resolveTextFillMark,
  readTextRangeFills,
  readTextFillRuns,
  replaceTextRangeFills,
  mapTextRangeFills,
} from './text/textFills';
export type { TextFillRun } from './text/textFills';
export {
  TEXT_LAYOUT_FORMAT_KEYS,
  isTextLayoutFormat,
} from './text/textLayoutInputs';
