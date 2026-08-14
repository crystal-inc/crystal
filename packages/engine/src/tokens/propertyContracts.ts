export type TokenResolvedKind =
  | 'color'
  | 'number'
  | 'boolean'
  | 'string'
  | 'typography'
  | 'boxShadow'
  | 'border';

export interface TokenPropertyContractDefinition {
  readonly resolvedKind: TokenResolvedKind;
}

const number = { resolvedKind: 'number' } as const;
const color = { resolvedKind: 'color' } as const;
const string = { resolvedKind: 'string' } as const;

export const TOKEN_PROPERTY_CONTRACTS: Readonly<
  Record<string, TokenPropertyContractDefinition>
> = Object.freeze({
  'geometry.x': number,
  'geometry.y': number,
  'geometry.width': number,
  'geometry.height': number,
  'geometry.rotation': number,
  'layout.minWidth': number,
  'layout.maxWidth': number,
  'layout.minHeight': number,
  'layout.maxHeight': number,
  'layout.gap': number,
  'layout.paddingTop': number,
  'layout.paddingRight': number,
  'layout.paddingBottom': number,
  'layout.paddingLeft': number,
  'appearance.opacity': number,
  'appearance.visible': { resolvedKind: 'boolean' },
  'fill.paint': color,
  'fill.opacity': number,
  'stroke.paint': color,
  'stroke.opacity': number,
  'stroke.width': number,
  'effect.color': color,
  'effect.radius': number,
  'effect.spread': number,
  'effect.offsetX': number,
  'effect.offsetY': number,
  'cornerRadius.all': number,
  'cornerRadius.topLeft': number,
  'cornerRadius.topRight': number,
  'cornerRadius.bottomRight': number,
  'cornerRadius.bottomLeft': number,
  'text.content': string,
  'text.fontFamily': string,
  'text.fontWeight': number,
  'text.fontSize': number,
  'text.lineHeight': number,
  'text.letterSpacing': number,
  'text.paragraphSpacing': number,
  'text.paragraphIndent': number,
  'text.textCase': string,
  'text.textDecoration': string,
  'text.typography': { resolvedKind: 'typography' },
  'effect.boxShadow': { resolvedKind: 'boxShadow' },
  'border.all': { resolvedKind: 'border' },
  'border.color': color,
  'border.width': number,
});
