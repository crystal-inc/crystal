const NAMES: Readonly<Record<string, string>> = {
  radius: 'corner radius',
  fontSize: 'font size',
  fontWeight: 'font weight',
  w: 'width',
  h: 'height',
  'padding.top': 'top padding',
  'padding.right': 'right padding',
  'padding.bottom': 'bottom padding',
  'padding.left': 'left padding',
};

/** What a person calls an attribute of a linked layer. */
export const attributeName = (attr: string): string => NAMES[attr] ?? attr;

const size = (value: number) => String(Math.round(value * 100) / 100);

/**
 * A value of a linked layer as a person reads it: a measured size without its
 * long fraction, and a radius that differs by corner as its four corners.
 */
export function valueText(attr: string, value: unknown): string {
  if (value === undefined || value === null) return '—';
  if (typeof value === 'number') return size(value);
  const text = String(value);
  return attr === 'radius' && text.includes(' ')
    ? text
        .split(' ')
        .map((corner) => size(Number(corner)))
        .join(' / ')
    : text;
}
