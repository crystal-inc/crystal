/// <reference types="@figma/plugin-typings" />

/**
 * Figma's own change vocabulary, answered word by word.
 *
 * This is the DERIVATION `CARRIED_PROPERTY_ALIASES` cannot perform where it
 * lives: `NodeChangeProperty` is a TypeScript type with no runtime value, and
 * `@repo/canvas-sync/src` deliberately imports no host SDK — that is what lets
 * every decision in the package be a table test over literals, and what lets
 * `@repo/product` consume `observe/` with the Figma typings absent entirely.
 *
 * Here the typings ARE present (a devDependency, and nothing ships from
 * `__tests__/`), so the map below can be exhaustive over the union. Two guards
 * come out of that, and they are the point:
 *
 * - `satisfies Record<NodeChangeProperty, …>` stops COMPILING when the typings
 *   gain a word, so a Figma release cannot quietly add an edit nobody answered
 *   for. `carriedPropertyAliases.types.test.ts` is what runs that half under
 *   `vitest`, beside the ordinary suite.
 * - The runtime assertions in `carriedPropertyAliases.test.ts` compare it
 *   against the shipped table in BOTH directions.
 *
 * `null` means the word describes something canvas sync does not carry — a
 * prototype reaction, an export setting, an auto-layout field. `'structural'`
 * means it is a move in the tree rather than a value, which is what
 * `STRUCTURAL_ALIASES` answers.
 */

import type { SyncProperty } from '../../src/properties';

export const FIGMA_CHANGE_WORDS = {
  pointCount: null,
  name: 'name',
  width: 'width',
  height: 'height',
  minWidth: 'flexChild',
  maxWidth: 'flexChild',
  minHeight: 'flexChild',
  maxHeight: 'flexChild',
  parent: 'structural',
  pluginData: null,
  constraints: 'constraints',
  locked: 'locked',
  visible: 'visible',
  opacity: 'opacity',
  blendMode: 'blendMode',
  layoutGrids: 'layoutGrids',
  guides: null,
  characters: 'characters',
  openTypeFeatures: null,
  styledTextSegments: null,
  vectorNetwork: null,
  effects: 'effects',
  exportSettings: null,
  arcData: null,
  autoRename: null,
  fontName: null,
  innerRadius: null,
  fontSize: null,
  lineHeight: null,
  leadingTrim: null,
  paragraphIndent: null,
  paragraphSpacing: null,
  listSpacing: null,
  hangingPunctuation: null,
  hangingList: null,
  letterSpacing: null,
  textAlignHorizontal: null,
  textAlignVertical: null,
  textCase: null,
  textDecoration: null,
  textAutoResize: null,
  textTruncation: null,
  maxLines: null,
  fills: 'fills',
  topLeftRadius: 'cornerRadius',
  topRightRadius: 'cornerRadius',
  bottomLeftRadius: 'cornerRadius',
  bottomRightRadius: 'cornerRadius',
  constrainProportions: null,
  strokes: 'strokes',
  strokeWeight: 'strokes',
  strokeAlign: 'strokes',
  strokeCap: 'strokes',
  strokeJoin: null,
  strokeMiterLimit: null,
  booleanOperation: null,
  overflowDirection: null,
  dashPattern: 'strokes',
  backgrounds: null,
  handleMirroring: null,
  cornerRadius: 'cornerRadius',
  cornerSmoothing: null,
  relativeTransform: 'x',
  x: 'x',
  y: 'y',
  rotation: 'rotation',
  isMask: 'isMask',
  maskType: null,
  clipsContent: 'clipContent',
  type: null,
  overlayPositionType: null,
  overlayBackgroundInteraction: null,
  overlayBackground: null,
  prototypeStartNode: null,
  prototypeBackgrounds: null,
  expanded: null,
  fillStyleId: null,
  strokeStyleId: null,
  backgroundStyleId: null,
  textStyleId: null,
  effectStyleId: null,
  gridStyleId: null,
  description: null,
  layoutMode: 'flexLayout',
  layoutWrap: 'flexLayout',
  paddingLeft: 'flexLayout',
  paddingTop: 'flexLayout',
  paddingRight: 'flexLayout',
  paddingBottom: 'flexLayout',
  itemSpacing: 'flexLayout',
  counterAxisSpacing: null,
  layoutAlign: 'flexChild',
  counterAxisSizingMode: 'flexLayout',
  primaryAxisSizingMode: 'flexLayout',
  primaryAxisAlignItems: 'flexLayout',
  counterAxisAlignItems: 'flexLayout',
  counterAxisAlignContent: null,
  layoutGrow: 'flexChild',
  layoutPositioning: 'flexChild',
  itemReverseZIndex: 'flexLayout',
  hyperlink: null,
  mediaData: null,
  stokeTopWeight: 'strokes',
  strokeBottomWeight: 'strokes',
  strokeLeftWeight: 'strokes',
  strokeRightWeight: 'strokes',
  reactions: null,
  flowStartingPoints: null,
  shapeType: null,
  connectorStart: null,
  connectorEnd: null,
  connectorLineType: null,
  connectorStartStrokeCap: null,
  connectorEndStrokeCap: null,
  codeLanguage: null,
  widgetSyncedState: null,
  componentPropertyDefinitions: null,
  componentPropertyReferences: null,
  componentProperties: 'componentProperties',
  embedData: null,
  linkUnfurlData: null,
  text: 'characters',
  authorVisible: null,
  authorName: null,
  code: null,
  textBackground: null,
  gridAutoTracks: null,
  gridItemsPositioning: null,
  animationStyles: null,
  animations: null,
  manualKeyframeTracks: null,
} as const satisfies Record<NodeChangeProperty, SyncProperty | 'structural' | null>;

/**
 * Words the alias table holds that figma never announces.
 *
 * Kept rather than deleted — see the table's own header for why the cost is
 * asymmetric — but DECLARED here, so the set cannot quietly grow.
 */
export const NOT_FIGMA_WORDS: readonly string[] = [
  'absoluteTransform',
  'size',
  'textData',
  'variantProperties',
  'mainComponent',
  'overrides',
  // The two words figma's PROPERTY surface uses for a container's own sizing.
  // Its CHANGE vocabulary announces the same fact under `primaryAxisSizingMode`
  // / `counterAxisSizingMode` instead, so these never fire here — kept for the
  // same asymmetric-cost reason as the six above.
  'layoutSizingHorizontal',
  'layoutSizingVertical',
];

/** The same, for the structural set. Only `parent` is a figma word. */
export const NOT_FIGMA_STRUCTURAL: readonly string[] = ['order', 'index', 'childrenIds'];
