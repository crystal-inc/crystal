import type { WebImportLayerNode, WebImportTextRun } from '@repo/api-contracts';

type Frame = Extract<WebImportLayerNode, { kind: 'frame' }>;
type Text = Extract<WebImportLayerNode, { kind: 'text' }>;
/** Reflow a captured logical paragraph, preserving its column and inline styles. */
export function coalesceCapturedText(
  frame: Frame,
): readonly WebImportLayerNode[] {
  const paragraph = frame.textFlow;
  if (!paragraph || !frame.layout || !frame.children.length)
    return frame.children;
  const leaves: Text[] = [];
  const collect = (
    children: readonly WebImportLayerNode[],
    x = 0,
    y = 0,
  ): boolean =>
    children.every((child) => {
      if (child.kind === 'text') {
        leaves.push({
          ...child,
          rect: { ...child.rect, x: x + child.rect.x, y: y + child.rect.y },
        });
        return true;
      }
      return (
        child.kind === 'frame' &&
        !!paragraph.segments &&
        collect(child.children, x + child.rect.x, y + child.rect.y)
      );
    });
  if (!collect(frame.children) || !leaves.length) return frame.children;
  // Style-only leaves carry whitespace/BR typography, never paragraph geometry.
  const painted = leaves.filter(
    (leaf) => leaf.rect.width > 0 && leaf.rect.height > 0,
  );
  if (!painted.length) return frame.children;
  const first = painted[0]!;
  const bySource = new Map(
    leaves
      .filter((leaf) => leaf.text.sourceId !== undefined)
      .map((leaf) => [leaf.text.sourceId, leaf.text]),
  );
  const runs: WebImportTextRun[] = [];
  for (const segment of paragraph.segments ?? []) {
    const style =
      segment.sourceId === undefined
        ? first.text
        : bySource.get(segment.sourceId);
    // Missing capture leaves mean the semantic paragraph was truncated or hidden.
    // Retain the measured subtree rather than inventing a replacement style.
    if (!style) return frame.children;
    const {
      runs: _runs,
      sourceId: _sourceId,
      measured: _measured,
      ...typography
    } = style;
    if (segment.characters)
      runs.push({ ...typography, characters: segment.characters });
  }
  if (
    paragraph.segments &&
    runs.map((run) => run.characters).join('') !== paragraph.characters
  )
    return frame.children;
  const [top, right, bottom, left] = frame.layout.padding;
  const lineHeight = (leaf: Text) =>
    leaf.text.lineHeight?.unit === 'px'
      ? leaf.text.lineHeight.value
      : leaf.text.lineHeight?.unit === 'percent'
        ? (leaf.text.fontSize * leaf.text.lineHeight.value) / 100
        : leaf.text.fontSize * 1.2;
  const anonymous = frame.layout.display !== 'block';
  const minX = Math.min(...painted.map((leaf) => leaf.rect.x));
  const maxX = Math.max(
    ...painted.map((leaf) => leaf.rect.x + leaf.rect.width),
  );
  const minY = Math.min(
    ...painted.map(
      (leaf) => leaf.rect.y - (lineHeight(leaf) - leaf.rect.height) / 2,
    ),
  );
  const maxY = Math.max(
    ...painted.map(
      (leaf) => leaf.rect.y + (lineHeight(leaf) + leaf.rect.height) / 2,
    ),
  );
  const width = anonymous
    ? maxX - minX
    : Math.max(0, frame.rect.width - left - right);
  const height =
    anonymous || frame.flow?.sizing.vertical === 'fixed'
      ? maxY - minY
      : Math.max(0, frame.rect.height - top - bottom);
  // CSS unitless line-height is resolved after font-size quantization. Its
  // computed px value can differ from the used line boxes by one or two CSS
  // units. Recover only that bounded difference from a uniform natural block;
  // fixed/min/max-height boxes and mixed typography are not line measurements.
  const firstLine = first.text.lineHeight;
  // Whitespace-only references also contribute to CSS line boxes.
  const uniform = leaves.every(
    (leaf) =>
      leaf.text.fontFamily === first.text.fontFamily &&
      leaf.text.fontSize === first.text.fontSize &&
      leaf.text.fontWeight === first.text.fontWeight &&
      leaf.text.fontStyle === first.text.fontStyle &&
      leaf.text.lineHeight?.unit === firstLine?.unit &&
      leaf.text.lineHeight?.value === firstLine?.value,
  );
  let usedLineHeight: { unit: 'px'; value: number } | undefined;
  if (
    !anonymous &&
    frame.flow?.sizing.vertical !== 'fixed' &&
    !frame.flow?.minHeight &&
    frame.flow?.maxHeight === undefined &&
    uniform &&
    firstLine?.unit === 'px' &&
    firstLine.value > 0
  ) {
    const rows = Math.round(height / firstLine.value);
    const used = height / rows;
    if (rows > 0 && Math.abs(used - firstLine.value) <= 1 / 32)
      usedLineHeight = { unit: 'px', value: used };
  }
  return [
    {
      ...first,
      name: `${frame.name} text`,
      rect: {
        x: anonymous ? minX : left,
        y: anonymous || frame.flow?.sizing.vertical === 'fixed' ? minY : top,
        width,
        height,
      },
      flow: {
        participation: 'flow',
        sizing: {
          horizontal: paragraph.wrap ? 'fill' : 'hug',
          vertical: 'hug',
        },
        ...(anonymous && paragraph.wrap ? { maxWidth: width } : {}),
      },
      text: {
        ...first.text,
        measured: false,
        characters: paragraph.characters,
        ...(usedLineHeight ? { lineHeight: usedLineHeight } : {}),
        ...(paragraph.segments
          ? {
              runs: usedLineHeight
                ? runs.map((run) => ({ ...run, lineHeight: usedLineHeight }))
                : runs,
            }
          : {}),
        textAlign: paragraph.textAlign,
        wrapStrategy: paragraph.wrapStrategy,
        paragraphIndent: paragraph.paragraphIndent,
      },
    },
  ];
}
