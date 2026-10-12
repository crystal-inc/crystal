/**
 * Browser used rectangles are quantized to 1/64px. Normalized font advances
 * can exceed that rounded column by less than one unit; keep line breaking at
 * the unrounded constraint while leaving the node's authored box unchanged.
 */
export function paragraphLayoutCss(
  align: unknown,
  strategy: unknown,
  bounded = true,
): string {
  const wrap =
    strategy === 'balance' || strategy === 'pretty'
      ? `text-wrap:${strategy};`
      : '';
  if (!bounded || align === 'justify') return wrap;
  const offset =
    align === 'center' ? -1 / 128 : align === 'right' ? -1 / 64 : 0;
  return `${wrap}width:calc(100% + 0.015625px);margin-left:${offset}px;`;
}
