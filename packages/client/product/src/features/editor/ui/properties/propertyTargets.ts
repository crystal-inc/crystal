import { componentFieldTarget } from '@repo/engine/nodes';

/**
 * Canonical Product-side property addresses shared by inspector metadata,
 * decision lookups, and edit hooks. Engine owns their meaning and policy;
 * Product only gives the addresses stable names for its UI.
 */
export const PROPERTY_TARGET = {
  name: { kind: 'node-field', field: 'name' },
  transform: {
    x: componentFieldTarget('transform', ['x']),
    y: componentFieldTarget('transform', ['y']),
    width: componentFieldTarget('transform', ['width']),
    height: componentFieldTarget('transform', ['height']),
    rotation: componentFieldTarget('transform', ['rotation']),
    flipHorizontal: componentFieldTarget('transform', ['flipHorizontal']),
    skew: componentFieldTarget('transform', ['skew']),
  },
  constraints: {
    horizontal: componentFieldTarget('constraints', ['horizontal']),
    vertical: componentFieldTarget('constraints', ['vertical']),
  },
  children: {
    clipContent: componentFieldTarget('children', ['clipContent']),
    layout: {
      mode: componentFieldTarget('children', ['layout', 'mode']),
      primaryAxisAlign: componentFieldTarget('children', [
        'layout',
        'primaryAxisAlign',
      ]),
      crossAxisAlign: componentFieldTarget('children', [
        'layout',
        'crossAxisAlign',
      ]),
      paddingTop: componentFieldTarget('children', ['layout', 'paddingTop']),
      paddingRight: componentFieldTarget('children', [
        'layout',
        'paddingRight',
      ]),
      paddingBottom: componentFieldTarget('children', [
        'layout',
        'paddingBottom',
      ]),
      paddingLeft: componentFieldTarget('children', ['layout', 'paddingLeft']),
      gap: componentFieldTarget('children', ['layout', 'gap']),
      itemReverseZIndex: componentFieldTarget('children', [
        'layout',
        'itemReverseZIndex',
      ]),
      widthSizing: componentFieldTarget('children', ['layout', 'widthSizing']),
      heightSizing: componentFieldTarget('children', [
        'layout',
        'heightSizing',
      ]),
      wrap: componentFieldTarget('children', ['layout', 'wrap']),
    },
  },
  layoutChild: {
    sizingAlongPrimary: componentFieldTarget('layoutChild', [
      'sizingAlongPrimary',
    ]),
    sizingAlongCross: componentFieldTarget('layoutChild', ['sizingAlongCross']),
    isAbsolute: componentFieldTarget('layoutChild', ['isAbsolute']),
    primaryGrow: componentFieldTarget('layoutChild', ['primaryGrow']),
    alignSelf: componentFieldTarget('layoutChild', ['alignSelf']),
    minWidth: componentFieldTarget('layoutChild', ['minWidth']),
    maxWidth: componentFieldTarget('layoutChild', ['maxWidth']),
    minHeight: componentFieldTarget('layoutChild', ['minHeight']),
    maxHeight: componentFieldTarget('layoutChild', ['maxHeight']),
  },
  layoutGrids: componentFieldTarget('layoutGrids', ['grids']),
  radialShape: {
    pointCount: componentFieldTarget('radialShape', ['pointCount']),
    innerRatio: componentFieldTarget('radialShape', ['innerRatio']),
  },
  fills: componentFieldTarget('fills', ['fills']),
  strokes: componentFieldTarget('strokes', ['strokes']),
  cornerRadius: componentFieldTarget('cornerRadius', ['cornerRadius']),
  cornerSmoothing: componentFieldTarget('cornerSmoothing', ['cornerSmoothing']),
  text: {
    content: { kind: 'text-field', field: 'content' },
    fontSize: { kind: 'text-field', field: 'fontSize' },
    fontFamily: { kind: 'text-field', field: 'fontFamily' },
    fontWeight: { kind: 'text-field', field: 'fontWeight' },
    lineHeight: { kind: 'text-field', field: 'lineHeight' },
    letterSpacing: { kind: 'text-field', field: 'letterSpacing' },
    paragraphSpacing: { kind: 'text-field', field: 'paragraphSpacing' },
    textAlign: { kind: 'text-field', field: 'textAlign' },
    listStyle: { kind: 'text-field', field: 'listStyle' },
    textCase: { kind: 'text-field', field: 'textCase' },
    textDecoration: { kind: 'text-field', field: 'textDecoration' },
    verticalAlign: componentFieldTarget('text', ['verticalAlign']),
    autoResize: componentFieldTarget('text', ['autoResize']),
    leadingTrim: componentFieldTarget('text', ['leadingTrim']),
    textTruncation: componentFieldTarget('text', ['textTruncation']),
  },
  effects: componentFieldTarget('effects', ['effects']),
  appearance: {
    opacity: componentFieldTarget('appearance', ['opacity']),
    blendMode: componentFieldTarget('appearance', ['blendMode']),
  },
  arrowheads: {
    start: componentFieldTarget('arrowheads', ['startArrowhead']),
    end: componentFieldTarget('arrowheads', ['endArrowhead']),
  },
  image: {
    src: componentFieldTarget('image', ['src']),
    fit: componentFieldTarget('image', ['fit']),
    adjustments: componentFieldTarget('image', ['adjustments']),
    tileScale: componentFieldTarget('image', ['tileScale']),
  },
  path: {
    subPaths: componentFieldTarget('path', ['subPaths']),
  },
  exportSettings: componentFieldTarget('exportSettings', ['settings']),
  instance: {
    componentSetId: componentFieldTarget('instance', ['componentSetId']),
    variantId: componentFieldTarget('instance', ['variantId']),
  },
  componentProperties: {
    value: (definitionId: string) =>
      componentFieldTarget('componentProperties', ['values', definitionId]),
  },
} as const satisfies Record<string, unknown>;
