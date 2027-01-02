import type { WebImportLayerNode, WebImportTextRun } from '@repo/api-contracts';

type Frame = Extract<WebImportLayerNode, { kind: 'frame' }>;
type Text = Extract<WebImportLayerNode, { kind: 'text' }>;
/**
 * How far a one-line paragraph may fall short of its column and still be the
 * thing that sized it. Measured on crystal.design (Chromium and WebKit, 44
 * one-line paragraphs): shrink-to-fit columns sit 0–1/64 px from their line,
 * constrained ones at least 20 px away. Half a pixel keeps both clear.
 */
const CONTENT_WIDTH_SLACK = 0.5;
/** A text that is there for its style alone: no characters, no size. */
const isStyleOnly = (node: WebImportLayerNode): boolean =>
  node.kind === 'text' &&
  node.text.characters === '' &&
  node.rect.width === 0 &&
  node.rect.height === 0;

/** Reflow a captured logical paragraph, preserving its column and inline styles. */
export function coalesceCapturedText(
  frame: Frame,
): readonly WebImportLayerNode[] {
  const reflowed = reflowParagraph(frame) ?? frame.children;
  // Without a paragraph to style they would be empty layers.
  return reflowed.some(isStyleOnly)
    ? reflowed.filter((node) => !isStyleOnly(node))
    : reflowed;
}

function reflowParagraph(frame: Frame): readonly WebImportLayerNode[] | null {
  const paragraph = frame.textFlow;
  if (!paragraph || !frame.layout || !frame.children.length) return null;
  const leaves: Text[] = [];
  const collect = (
    children: readonly WebImportLayerNode[],
    x = 0,
    y = 0,
  ): boolean =>
    children.every((child) => {
      // Imports create no behaviors, so links and states reflow; opaque sources stay measured.
      if (
        child.interaction?.opaqueControl ||
        child.interaction?.unsupported?.length
      )
        return false;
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
  if (!collect(frame.children) || !leaves.length) return null;
  // Style-only leaves carry whitespace/BR typography, never paragraph geometry.
  const painted = leaves.filter(
    (leaf) => leaf.rect.width > 0 && leaf.rect.height > 0,
  );
  if (!painted.length) return null;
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
    if (!style) return null;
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
    return null;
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
  // The browser's line count is in the fragments: one line when there is no
  // forced break, no fragment spans more than one line box, and every fragment
  // sits on the first one's line. When that one line also reaches its column,
  // the column was sized BY the line (shrink-to-fit labels and chips meet it to
  // the 1/64 px layout quantum; a constraining column leaves real slack), so
  // the width belongs to the content. Filling it would hand Crystal's layout a
  // wrap width it can exceed by a trailing letter spacing, a few hundredths of
  // shaping, or a substituted font, and wrap a one-line label.
  const centre = (leaf: Text) => leaf.rect.y + leaf.rect.height / 2;
  const oneLine =
    !paragraph.characters.includes('\n') &&
    painted.every(
      (leaf) =>
        leaf.rect.height < lineHeight(leaf) * 1.5 &&
        Math.abs(centre(leaf) - centre(first)) < lineHeight(first) / 2,
    );
  // A centred or end-aligned line is placed by its column, and Crystal's line
  // can come out NARROWER than the browser's too (WebKit's synthesized bold is
  // wider), which a content-sized box would push off centre, unless the
  // column is itself shrink-to-fit: then it is exactly as wide as the line,
  // aligning inside it places nothing, and its parent places the column.
  const shrinkToFit = !anonymous && frame.flow?.sizing.horizontal === 'hug';
  const contentSized =
    paragraph.wrap &&
    (paragraph.textAlign === 'left' || shrinkToFit) &&
    oneLine &&
    maxX - minX >= width - CONTENT_WIDTH_SLACK;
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
          horizontal: paragraph.wrap && !contentSized ? 'fill' : 'hug',
          vertical: 'hug',
        },
        ...(anonymous && paragraph.wrap && !contentSized
          ? { maxWidth: width }
          : {}),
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
