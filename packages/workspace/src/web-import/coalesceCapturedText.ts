import type { WebImportLayerNode } from '@repo/api-contracts';

type Frame = Extract<WebImportLayerNode, { kind: 'frame' }>;
/** Reflow the logical paragraph rather than freezing browser line fragments. */
export function coalesceCapturedText(
  frame: Frame,
): readonly WebImportLayerNode[] {
  if (
    !frame.textFlow ||
    !frame.children.length ||
    frame.children.some((child) => child.kind !== 'text')
  )
    return frame.children;
  const first = frame.children[0]!;
  if (first.kind !== 'text') return frame.children;
  const [top, right, , left] = frame.layout?.padding ?? [0, 0, 0, 0];
  const lineBottom = frame.children.reduce((bottom, child) => {
    if (child.kind !== 'text') return bottom;
    const lineHeight =
      child.text.lineHeight?.unit === 'px'
        ? child.text.lineHeight.value
        : child.text.lineHeight?.unit === 'percent'
          ? (child.text.fontSize * child.text.lineHeight.value) / 100
          : child.text.fontSize * 1.2;
    return Math.max(
      bottom,
      child.rect.y + (child.rect.height + lineHeight) / 2,
    );
  }, 0);
  return [
    {
      ...first,
      name: `${frame.name} text`,
      rect: {
        x: left,
        y: top,
        width: Math.max(0, frame.rect.width - left - right),
        height: Math.max(0, lineBottom - top),
      },
      flow: {
        participation: 'flow',
        sizing: {
          horizontal: frame.textFlow.wrap ? 'fill' : 'hug',
          vertical: 'hug',
        },
      },
      text: {
        ...first.text,
        measured: false,
        characters: frame.textFlow.characters,
        textAlign: frame.textFlow.textAlign,
        paragraphIndent: frame.textFlow.paragraphIndent,
      },
    },
  ];
}
