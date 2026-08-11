import type { PropertyTarget } from '@repo/engine/nodes';

const componentField = <
  Component extends Extract<
    PropertyTarget,
    { kind: 'component-field' }
  >['component'],
  Path extends Extract<
    PropertyTarget,
    { kind: 'component-field'; component: Component }
  >['path'],
>(
  component: Component,
  path: Path,
) => ({ kind: 'component-field', component, path }) as const;

/**
 * Canonical Product-side property addresses shared by inspector metadata,
 * decision lookups, and edit hooks. Engine owns their meaning and policy;
 * Product only gives the addresses stable names for its UI.
 */
export const PROPERTY_TARGET = {
  name: { kind: 'node-field', field: 'name' },
  transform: {
    x: componentField('transform', ['x']),
    y: componentField('transform', ['y']),
    width: componentField('transform', ['width']),
    height: componentField('transform', ['height']),
    rotation: componentField('transform', ['rotation']),
    flipHorizontal: componentField('transform', ['flipHorizontal']),
    skew: componentField('transform', ['skew']),
  },
  constraints: {
    horizontal: componentField('constraints', ['horizontal']),
    vertical: componentField('constraints', ['vertical']),
  },
  children: {
    clipContent: componentField('children', ['clipContent']),
    layout: {
      mode: componentField('children', ['layout', 'mode']),
      primaryAxisAlign: componentField('children', [
        'layout',
        'primaryAxisAlign',
      ]),
      crossAxisAlign: componentField('children', ['layout', 'crossAxisAlign']),
      paddingTop: componentField('children', ['layout', 'paddingTop']),
      paddingRight: componentField('children', ['layout', 'paddingRight']),
      paddingBottom: componentField('children', ['layout', 'paddingBottom']),
      paddingLeft: componentField('children', ['layout', 'paddingLeft']),
      gap: componentField('children', ['layout', 'gap']),
      itemReverseZIndex: componentField('children', [
        'layout',
        'itemReverseZIndex',
      ]),
      widthSizing: componentField('children', ['layout', 'widthSizing']),
      heightSizing: componentField('children', ['layout', 'heightSizing']),
      wrap: componentField('children', ['layout', 'wrap']),
    },
  },
  layoutChild: {
    sizingAlongPrimary: componentField('layoutChild', ['sizingAlongPrimary']),
    sizingAlongCross: componentField('layoutChild', ['sizingAlongCross']),
    isAbsolute: componentField('layoutChild', ['isAbsolute']),
    primaryGrow: componentField('layoutChild', ['primaryGrow']),
    alignSelf: componentField('layoutChild', ['alignSelf']),
    minWidth: componentField('layoutChild', ['minWidth']),
    maxWidth: componentField('layoutChild', ['maxWidth']),
    minHeight: componentField('layoutChild', ['minHeight']),
    maxHeight: componentField('layoutChild', ['maxHeight']),
  },
  layoutGrids: componentField('layoutGrids', ['grids']),
  radialShape: {
    pointCount: componentField('radialShape', ['pointCount']),
    innerRatio: componentField('radialShape', ['innerRatio']),
  },
  fills: componentField('fills', ['fills']),
  strokes: componentField('strokes', ['strokes']),
  cornerRadius: componentField('cornerRadius', ['cornerRadius']),
  cornerSmoothing: componentField('cornerSmoothing', ['cornerSmoothing']),
  text: {
    content: { kind: 'text-field', field: 'content' },
    fontSize: { kind: 'text-field', field: 'fontSize' },
    fontFamily: { kind: 'text-field', field: 'fontFamily' },
    fontWeight: { kind: 'text-field', field: 'fontWeight' },
    lineHeight: { kind: 'text-field', field: 'lineHeight' },
    letterSpacing: { kind: 'text-field', field: 'letterSpacing' },
    paragraphSpacing: { kind: 'text-field', field: 'paragraphSpacing' },
    textCase: { kind: 'text-field', field: 'textCase' },
    textDecoration: { kind: 'text-field', field: 'textDecoration' },
    verticalAlign: componentField('text', ['verticalAlign']),
    autoResize: componentField('text', ['autoResize']),
    leadingTrim: componentField('text', ['leadingTrim']),
    textTruncation: componentField('text', ['textTruncation']),
  },
  effects: componentField('effects', ['effects']),
  appearance: {
    opacity: componentField('appearance', ['opacity']),
    blendMode: componentField('appearance', ['blendMode']),
  },
  arrowheads: {
    start: componentField('arrowheads', ['startArrowhead']),
    end: componentField('arrowheads', ['endArrowhead']),
  },
  image: {
    src: componentField('image', ['src']),
    fit: componentField('image', ['fit']),
    adjustments: componentField('image', ['adjustments']),
    tileScale: componentField('image', ['tileScale']),
  },
  path: {
    subPaths: componentField('path', ['subPaths']),
  },
  exportSettings: componentField('exportSettings', ['settings']),
  instance: {
    componentSetId: componentField('instance', ['componentSetId']),
    variantId: componentField('instance', ['variantId']),
  },
  componentProperties: {
    value: (definitionId: string) =>
      componentField('componentProperties', ['values', definitionId]),
  },
} as const satisfies Record<string, unknown>;
