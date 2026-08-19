/// <reference types="@figma/plugin-typings" />

/**
 * The guard that keeps `CARRIED_PROPERTY_ALIASES` from being a hand-kept second
 * list.
 *
 * The alias table cannot be DERIVED from Figma's own vocabulary: `NodeChangeProperty`
 * is a TypeScript type with no runtime value, and `@repo/canvas-sync` deliberately
 * imports no host SDK — that is what lets every decision in the package be a table
 * test over literals, and what lets `@repo/product` consume `observe/` without the
 * Figma typings being present at all.
 *
 * So the derivation happens HERE instead, where the typings are a devDependency and
 * nothing ships. `FIGMA_CHANGE_WORDS` is exhaustive over the union by construction:
 * bumping `@figma/plugin-typings` to a version with a new word stops this file
 * compiling until somebody answers for it. The runtime assertions then compare it
 * against the shipped table in both directions, so a word that means something and
 * is missing fails, and a word that means nothing and is present fails too.
 *
 * The five gaps this was written after — `strokeCap` and the four per-side stroke
 * weights, one of them carrying figma\'s own typo — would each have failed here.
 */

import { describe, expect, it } from 'vitest';
import { CARRIED_PROPERTY_ALIASES, STRUCTURAL_ALIASES } from '../../src/observe';
import { SYNC_PROPERTIES, type SyncProperty } from '../../src/properties';

/**
 * Every word figma can announce, and the neutral property it names.
 *
 * `null` means the word describes something canvas sync does not carry — a
 * prototype reaction, an export setting, an auto-layout field. `'structural'`
 * means it is a move in the tree rather than a value, which is what
 * {@link STRUCTURAL_ALIASES} answers.
 */
const FIGMA_CHANGE_WORDS = {
  pointCount: null,
  name: 'name',
  width: 'width',
  height: 'height',
  minWidth: null,
  maxWidth: null,
  minHeight: null,
  maxHeight: null,
  parent: 'structural',
  pluginData: null,
  constraints: null,
  locked: 'locked',
  visible: 'visible',
  opacity: 'opacity',
  blendMode: 'blendMode',
  layoutGrids: null,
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
  clipsContent: null,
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
  layoutMode: null,
  layoutWrap: null,
  paddingLeft: null,
  paddingTop: null,
  paddingRight: null,
  paddingBottom: null,
  itemSpacing: null,
  counterAxisSpacing: null,
  layoutAlign: null,
  counterAxisSizingMode: null,
  primaryAxisSizingMode: null,
  primaryAxisAlignItems: null,
  counterAxisAlignItems: null,
  counterAxisAlignContent: null,
  layoutGrow: null,
  layoutPositioning: null,
  itemReverseZIndex: null,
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
const NOT_FIGMA_WORDS: readonly string[] = [
  'absoluteTransform',
  'size',
  'textData',
  'variantProperties',
  'mainComponent',
  'overrides',
];

/** The same, for the structural set. Only `parent` is a figma word. */
const NOT_FIGMA_STRUCTURAL: readonly string[] = ['order', 'index', 'childrenIds'];

describe('the alias table against figma\'s own vocabulary', () => {
  it('carries every announced word that names a property the neutral model holds', () => {
    const missing = Object.entries(FIGMA_CHANGE_WORDS)
      .filter(([word, property]) => property !== null && property !== 'structural' && CARRIED_PROPERTY_ALIASES[word] === undefined)
      .map(([word]) => word);

    expect(missing).toEqual([]);
  });

  it('names each of them as the SAME property this side reports it under', () => {
    // A word mapped to the wrong property reads the node and compares the wrong
    // value, which is a silence that looks exactly like agreement.
    const wrong = Object.entries(FIGMA_CHANGE_WORDS)
      .filter(([word, property]) => property !== null && property !== 'structural' && CARRIED_PROPERTY_ALIASES[word] !== property)
      .map(([word, property]) => [word, property, CARRIED_PROPERTY_ALIASES[word]]);

    expect(wrong).toEqual([]);
  });

  it('answers a structural word structurally rather than as a value', () => {
    for (const [word, property] of Object.entries(FIGMA_CHANGE_WORDS)) {
      if (property !== 'structural') continue;
      expect(STRUCTURAL_ALIASES.has(word)).toBe(true);
      expect(CARRIED_PROPERTY_ALIASES[word]).toBeUndefined();
    }
  });

  it('does not claim a word figma announces about something sync does not carry', () => {
    const spurious = Object.entries(FIGMA_CHANGE_WORDS)
      .filter(([word, property]) => property === null && CARRIED_PROPERTY_ALIASES[word] !== undefined)
      .map(([word]) => word);

    expect(spurious).toEqual([]);
  });

  it('declares every table entry that is not a figma word at all', () => {
    const figma = new Set(Object.keys(FIGMA_CHANGE_WORDS));
    const undeclared = Object.keys(CARRIED_PROPERTY_ALIASES).filter(
      (word) => !figma.has(word) && !NOT_FIGMA_WORDS.includes(word),
    );
    const undeclaredStructural = [...STRUCTURAL_ALIASES].filter(
      (word) => !figma.has(word) && !NOT_FIGMA_STRUCTURAL.includes(word),
    );

    expect(undeclared).toEqual([]);
    expect(undeclaredStructural).toEqual([]);
  });

  it('maps every alias to a property the neutral model actually has', () => {
    for (const property of Object.values(CARRIED_PROPERTY_ALIASES)) {
      expect(SYNC_PROPERTIES).toContain(property);
    }
  });
});
