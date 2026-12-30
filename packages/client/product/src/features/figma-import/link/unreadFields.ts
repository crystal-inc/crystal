import type { ImportWarning } from '../importWarnings';
import type {
  ApiEffect,
  ApiNode,
  ApiPaint,
  ApiTextStyle,
} from './figmaApiTypes';

/** Every field of the type, so one that starts being read is never still reported. */
type Fields<T> = Readonly<Record<keyof T, true>>;

const NODE: Fields<ApiNode> = {
  id: true,
  type: true,
  name: true,
  visible: true,
  locked: true,
  opacity: true,
  blendMode: true,
  children: true,
  absoluteBoundingBox: true,
  relativeTransform: true,
  size: true,
  clipsContent: true,
  isMask: true,
  constraints: true,
  fills: true,
  fillOverrideTable: true,
  strokes: true,
  strokeWeight: true,
  individualStrokeWeights: true,
  strokeAlign: true,
  strokeCap: true,
  strokeDashes: true,
  fillGeometry: true,
  strokeGeometry: true,
  cornerRadius: true,
  cornerSmoothing: true,
  rectangleCornerRadii: true,
  arcData: true,
  effects: true,
  layoutGrids: true,
  exportSettings: true,
  characters: true,
  style: true,
  characterStyleOverrides: true,
  styleOverrideTable: true,
  lineTypes: true,
  lineIndentations: true,
  componentId: true,
  componentPropertyReferences: true,
  componentPropertyDefinitions: true,
  componentProperties: true,
  layoutMode: true,
  layoutWrap: true,
  itemSpacing: true,
  counterAxisSpacing: true,
  counterAxisAlignContent: true,
  paddingTop: true,
  paddingRight: true,
  paddingBottom: true,
  paddingLeft: true,
  primaryAxisAlignItems: true,
  counterAxisAlignItems: true,
  primaryAxisSizingMode: true,
  counterAxisSizingMode: true,
  layoutSizingHorizontal: true,
  layoutSizingVertical: true,
  strokesIncludedInLayout: true,
  itemReverseZIndex: true,
  layoutPositioning: true,
  layoutGrow: true,
  layoutAlign: true,
  minWidth: true,
  maxWidth: true,
  minHeight: true,
  maxHeight: true,
};
const PAINT: Fields<ApiPaint> = {
  type: true,
  visible: true,
  opacity: true,
  blendMode: true,
  color: true,
  gradientHandlePositions: true,
  gradientStops: true,
  scaleMode: true,
  imageRef: true,
  imageTransform: true,
  scalingFactor: true,
  rotation: true,
};
const EFFECT: Fields<ApiEffect> = {
  type: true,
  visible: true,
  radius: true,
  color: true,
  offset: true,
  spread: true,
  blendMode: true,
};
const TEXT: Fields<ApiTextStyle> = {
  fontFamily: true,
  fontPostScriptName: true,
  fontStyle: true,
  italic: true,
  fontWeight: true,
  fontSize: true,
  textCase: true,
  textDecoration: true,
  textAlignHorizontal: true,
  textAlignVertical: true,
  letterSpacing: true,
  fills: true,
  hyperlink: true,
  paragraphSpacing: true,
  paragraphIndent: true,
  textAutoResize: true,
  textTruncation: true,
  maxLines: true,
  lineHeightPx: true,
  lineHeightPercent: true,
  lineHeightPercentFontSize: true,
  lineHeightUnit: true,
};

/** Said again by a field that is read, or nothing a design shows or does. */
const SAID_ELSEWHERE = new Set([
  'absoluteRenderBounds',
  'background',
  'booleanOperation',
  'layoutVersion',
  'overrides',
  'rotation',
  'vectorNetwork',
  'authorVisible',
  'isMaskOutline',
  // A grid is reported as one thing, not by each of its settings.
  'gridRowCount',
  'gridColumnCount',
  'gridRowGap',
  'gridColumnGap',
  'gridColumnsSizing',
  'gridRowsSizing',
  'gridChildHorizontalAlign',
  'gridChildVerticalAlign',
  'gridRowSpan',
  'gridColumnSpan',
  'gridRowAnchorIndex',
  'gridColumnAnchorIndex',
  // The import's own words for the usual case.
  'isOverrideOverTextStyle',
  'semanticItalic',
  'semanticWeight',
]);

/** What a field holds when it changes nothing, where Figma writes that out. */
const USUAL: Readonly<Record<string, unknown>> = {
  scrollBehavior: 'SCROLLS',
  uniformScaleFactor: 1,
  strokeJoin: 'MITER',
  blurType: 'NORMAL',
  strokeType: 'BASIC',
};

const isUsual = (field: string, value: unknown): boolean =>
  value === undefined ||
  value === null ||
  value === false ||
  value === USUAL[field] ||
  (typeof value === 'object' &&
    Object.entries(value).every(([key, inner]) => isUsual(key, inner)));

const HOLDS_LAYERS = new Set([
  'DOCUMENT',
  'CANVAS',
  'FRAME',
  'GROUP',
  'TRANSFORM_GROUP',
  'SECTION',
  'COMPONENT',
  'COMPONENT_SET',
  'INSTANCE',
  'BOOLEAN_OPERATION',
]);

/** `strokeJoin` as `stroke join`. */
const inWords = (field: string) =>
  field.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase();

/**
 * What Figma says of a layer that the import does not read, by the field's name, so also what
 * Figma adds later. The layer comes in without it.
 */
export function unreadFields(node: ApiNode): ImportWarning[] {
  const unread = new Set<string>();
  const look = (given: object, read: Readonly<Record<string, true>>) => {
    for (const [field, value] of Object.entries(given))
      if (
        !Object.hasOwn(read, field) &&
        !SAID_ELSEWHERE.has(field) &&
        !isUsual(field, value)
      )
        unread.add(field);
  };
  look(node, NODE);
  const warnings: ImportWarning[] = [];
  // Without layers in it the conversion skips such a layer, and says so itself.
  if (node.children?.length && !HOLDS_LAYERS.has(node.type))
    warnings.push({
      feature: 'Layer type',
      reason: `"${node.name ?? node.type}" (${node.type}) came in as a frame`,
    });
  for (const paint of [...(node.fills ?? []), ...(node.strokes ?? [])])
    look(paint, PAINT);
  for (const effect of node.effects ?? []) look(effect, EFFECT);
  for (const style of [
    node.style ?? {},
    ...Object.values(node.styleOverrideTable ?? {}),
  ])
    look(style, TEXT);
  for (const field of unread)
    warnings.push({
      feature: `Figma ${inWords(field)}`,
      reason: `"${node.name ?? node.type}" came in without its ${inWords(field)}`,
    });
  return warnings;
}
