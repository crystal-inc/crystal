/** Compute cursor/selection offsets to match PixiJS text rendering with align. */
export function computeTextOffsets(
  nodeWidth: number,
  nodeHeight: number,
  textHeight: number,
  textAlign: 'left' | 'center' | 'right',
  verticalAlign: 'top' | 'center' | 'bottom',
): { vaOffset: number; getLineXOffset: (lineWidth: number) => number } {
  let vaOffset = 0;
  if (verticalAlign === 'center') vaOffset = (nodeHeight - textHeight) / 2;
  else if (verticalAlign === 'bottom') vaOffset = nodeHeight - textHeight;

  const getLineXOffset = (lineWidth: number): number => {
    if (textAlign === 'center') return (nodeWidth - lineWidth) / 2;
    if (textAlign === 'right') return nodeWidth - lineWidth;
    return 0;
  };

  return { vaOffset, getLineXOffset };
}
