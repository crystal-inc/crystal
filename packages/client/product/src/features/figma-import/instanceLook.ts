import type { FigmaNodeChange } from './parseFigFile';

/** What a layer keeps whichever component it shows: what it is, where it stands, how it is bound. */
const OWN = new Set([
  'guid',
  'parentIndex',
  'type',
  'name',
  'visible',
  'locked',
  'size',
  'transform',
  'horizontalConstraint',
  'verticalConstraint',
  'stackPositioning',
  'stackChildPrimaryGrow',
  'stackChildAlignSelf',
  'overrideKey',
  'symbolData',
  'derivedSymbolData',
  'overriddenSymbolID',
  'componentKey',
  'componentPropDefs',
  'componentPropRefs',
  'componentPropAssignments',
]);

/**
 * An instance's own frame after its component was swapped: Figma keeps the component's paint,
 * corners and layout on the instance too, so what still is the old component's becomes the new
 * one's, and what was changed on the instance stays.
 */
export function withSwappedLook(
  node: FigmaNodeChange,
  from: FigmaNodeChange,
  to: FigmaNodeChange,
): FigmaNodeChange {
  const scale = node.symbolData?.uniformScaleFactor ?? 1;
  const [before, after] = [scaledLook(from, scale), scaledLook(to, scale)];
  const next = { ...node };
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)]))
    if (!OWN.has(field) && isSame(node[field], before[field]))
      next[field] = after[field];
  return next;
}

const isSame = (a: unknown, b: unknown) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** Lengths other than a layer's box and outline, for which Figma keeps the result itself. */
const LENGTHS = [
  'strokeWeight',
  'borderTopWeight',
  'borderRightWeight',
  'borderBottomWeight',
  'borderLeftWeight',
  'cornerRadius',
  'rectangleTopLeftCornerRadius',
  'rectangleTopRightCornerRadius',
  'rectangleBottomLeftCornerRadius',
  'rectangleBottomRightCornerRadius',
  'stackSpacing',
  'stackCounterSpacing',
  'stackPadding',
  'stackHorizontalPadding',
  'stackVerticalPadding',
  'stackPaddingTop',
  'stackPaddingRight',
  'stackPaddingBottom',
  'stackPaddingLeft',
  'fontSize',
  'paragraphSpacing',
] as const;

/** A layer drawn `scale` times as large, as Figma's Scale tool does with an instance. */
export function scaledLook(
  node: FigmaNodeChange,
  scale: number,
): FigmaNodeChange {
  if (scale === 1) return node;
  const next = { ...node };
  for (const field of LENGTHS) {
    const length = node[field];
    if (typeof length === 'number') next[field] = length * scale;
  }
  for (const field of ['lineHeight', 'letterSpacing'] as const) {
    const value = node[field];
    if (value?.units === 'PIXELS')
      next[field] = { ...value, value: value.value * scale };
  }
  if (node.dashPattern)
    next.dashPattern = node.dashPattern.map((length) => length * scale);
  if (node.effects)
    next.effects = node.effects.map((effect) => ({
      ...effect,
      ...(effect.radius !== undefined && { radius: effect.radius * scale }),
      ...(effect.spread !== undefined && { spread: effect.spread * scale }),
      ...(effect.offset && {
        offset: { x: effect.offset.x * scale, y: effect.offset.y * scale },
      }),
    }));
  for (const field of ['minSize', 'maxSize'] as const) {
    const { x, y } = node[field]?.value ?? {};
    if (x !== undefined || y !== undefined)
      next[field] = {
        value: {
          ...(x !== undefined && { x: x * scale }),
          ...(y !== undefined && { y: y * scale }),
        },
      };
  }
  if (node.textData?.styleOverrideTable)
    next.textData = {
      ...node.textData,
      styleOverrideTable: node.textData.styleOverrideTable.map((style) =>
        scaledLook(style, scale),
      ),
    };
  return next;
}
