import { componentFieldTarget } from '@repo/engine/nodes';
import { AUTO_LAYOUT_PROPERTY_TARGETS } from '@/features/editor/core/operations/autoLayoutPropertyTargets';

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
    flexLayout: AUTO_LAYOUT_PROPERTY_TARGETS.flexLayout,
    flexLayoutLeaf: AUTO_LAYOUT_PROPERTY_TARGETS.flexLayoutLeaf,
  },
  layoutChild: {
    sizing: componentFieldTarget('layoutChild', ['sizing']),
    participation: componentFieldTarget('layoutChild', ['participation']),
    bounds: componentFieldTarget('layoutChild', ['bounds']),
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
    fills: { kind: 'text-field', field: 'fills' },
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
    maxLines: componentFieldTarget('text', ['maxLines']),
    leadingTrim: componentFieldTarget('text', ['leadingTrim']),
    textTruncation: componentFieldTarget('text', ['textTruncation']),
  },
  effects: componentFieldTarget('effects', ['effects']),
  appearance: {
    visible: componentFieldTarget('appearance', ['visible']),
    locked: componentFieldTarget('appearance', ['locked']),
    opacity: componentFieldTarget('appearance', ['opacity']),
    blendMode: componentFieldTarget('appearance', ['blendMode']),
  },
  endpoints: {
    start: componentFieldTarget('endpoints', ['start']),
    end: componentFieldTarget('endpoints', ['end']),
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
  behavior: componentFieldTarget('behavior', ['entries']),
  prototype: {
    interactions: componentFieldTarget('prototype', ['interactions']),
    flowStart: componentFieldTarget('prototype', ['flowStart']),
  },
  instance: {
    componentSetId: componentFieldTarget('instance', ['componentSetId']),
    variantId: componentFieldTarget('instance', ['variantId']),
  },
  componentProperties: {
    value: (definitionId: string) =>
      componentFieldTarget('componentProperties', ['values', definitionId]),
  },
} as const satisfies Record<string, unknown>;
