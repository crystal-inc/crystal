/** The CSS properties React writes a bare number to without `px`. */
const UNITLESS = new Set(
  `animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth
  columnCount columns fillOpacity flex flexGrow flexNegative flexOrder flexPositive flexShrink
  floodOpacity fontWeight gridArea gridColumn gridColumnEnd gridColumnSpan gridColumnStart gridRow
  gridRowEnd gridRowSpan gridRowStart lineClamp lineHeight opacity order orphans scale stopOpacity
  strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth tabSize widows zIndex
  zoom WebkitLineClamp`.split(/\s+/),
);

/** A React `style` object as the CSS declarations React would write for it. */
export function cssFromStyleObject(
  style: Readonly<Record<string, unknown>>,
): string {
  return Object.entries(style)
    .flatMap(([name, value]) => {
      if (typeof value !== 'string' && typeof value !== 'number') return [];
      if (value === '') return [];
      if (name.startsWith('--')) return [`${name}:${value}`];
      const property = name
        .replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
        .replace(/^ms-/, '-ms-');
      const unit =
        typeof value === 'number' && value !== 0 && !UNITLESS.has(name)
          ? 'px'
          : '';
      return [`${property}:${value}${unit}`];
    })
    .join(';');
}
