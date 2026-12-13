import { sameCanonical } from '../../model/canonical';
import type { CrystalAttrValue, CrystalToken } from '../../model/types';
import {
  isUnitlessNumber,
  joinFont,
  splitFont,
  textKeyword,
} from './typography';

/**
 * Composite Tokens in the agent view's `<Tokens>` section, in CSS. Each part stays the
 * Token source it is (a literal or a `{reference}`), written verbatim:
 *
 *   typography cl.type {
 *     display { font: {cl.weight.semibold} {cl.size.display}/{cl.leading.tight} {cl.font.sans}; letter-spacing: {cl.tracking.display}; }
 *   }
 *   effect cl.shadow {
 *     window: 0 24px 64px #050E3C73;
 *   }
 *
 * The file keeps `{"parts":…}`; the view prints this form only when reading it back gives
 * the same parts, and the JSON form otherwise.
 */

const IDENTIFIER = '[A-Za-z0-9_][A-Za-z0-9_-]*';

/** `<name> {` opening a nested rule inside a Token block. */
export const NESTED_RULE = new RegExp(`^(${IDENTIFIER})\\s*\\{`);

/** Typography longhands, as CSS names them, and the part each one states. */
const TYPOGRAPHY_PROPERTIES: Readonly<Record<string, string>> = {
  'font-family': 'fontFamily',
  'font-size': 'fontSize',
  'font-weight': 'fontWeight',
  'line-height': 'lineHeight',
  'letter-spacing': 'letterSpacing',
  'text-transform': 'textCase',
  'text-decoration': 'textDecoration',
  'paragraph-spacing': 'paragraphSpacing',
  'text-indent': 'paragraphIndent',
};
const PROPERTY_OF_PART: ReadonlyMap<string, string> = new Map(
  Object.entries(TYPOGRAPHY_PROPERTIES).map(([property, part]) => [
    part,
    property,
  ]),
);

/**
 * The end of a value or rule starting at `start`: the first `;` (or, with `closing`, `}`)
 * outside quotes, `{…}` references, brackets and parentheses; `text.length` when none.
 */
function scanTo(text: string, start: number, closing: boolean): number {
  let depth = 0;
  let quote: string | null = null;
  for (let pos = start; pos < text.length; pos += 1) {
    const char = text[pos]!;
    if (quote !== null) {
      if (char === '\\') pos += 1;
      else if (char === quote) quote = null;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '{' || char === '[' || char === '(') depth += 1;
    else if (char === '}' && depth === 0 && closing) return pos;
    else if (char === '}' || char === ']' || char === ')') depth -= 1;
    else if (char === ';' && depth === 0 && !closing) return pos;
  }
  return text.length;
}

/** The `}` closing a nested rule whose body starts at `start`. */
export function ruleEnd(body: string, start: number): number {
  return scanTo(body, start, true);
}

/** A nested typography rule's body (between its braces) as the Token's parts. */
export function readTypographyRule(
  inner: string,
): { parts: Record<string, string> } | { error: string } {
  const parts: Record<string, string> = {};
  const state = (part: string, value: string): string | null => {
    if (Object.hasOwn(parts, part))
      return `typography: ${PROPERTY_OF_PART.get(part) ?? part} is stated twice`;
    parts[part] = value;
    return null;
  };
  let pos = 0;
  while (pos < inner.length) {
    const end = scanTo(inner, pos, false);
    const declaration = inner.slice(pos, end).trim();
    pos = end + 1;
    if (declaration === '') continue;
    const colon = declaration.indexOf(':');
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    if (colon === -1 || value === '')
      return {
        error: 'expected "<property>: <value>;" inside typography rule',
      };
    if (property === 'font') {
      const split = splitFont(value);
      if (!('value' in split)) return { error: `typography: ${split.error}` };
      if (split.value.style !== undefined && split.value.style !== 'normal')
        return { error: 'typography: a typography Token has no font style' };
      // CSS reads `16px/1.4` as 1.4× the size, a Token's line height as 1.4px: say which.
      if (
        split.value.lineHeight !== undefined &&
        isUnitlessNumber(split.value.lineHeight)
      )
        return {
          error: `typography: font line height "${split.value.lineHeight}" needs a unit ("<n>%" or "<n>px"), or write it as line-height`,
        };
      for (const [part, text] of [
        ['fontWeight', split.value.weight],
        ['fontSize', split.value.size],
        ['lineHeight', split.value.lineHeight],
        ['fontFamily', split.value.family],
      ] as const) {
        if (text === undefined) continue;
        const error = state(part, text);
        if (error) return { error };
      }
      continue;
    }
    const part = TYPOGRAPHY_PROPERTIES[property];
    if (part === undefined)
      return {
        error: `typography: unknown property "${property}"; expected font, ${Object.keys(TYPOGRAPHY_PROPERTIES).join(', ')}`,
      };
    const error = state(
      part,
      part === 'textCase'
        ? textKeyword('case', value)
        : part === 'textDecoration'
          ? textKeyword('decoration', value)
          : value,
    );
    if (error) return { error };
  }
  return { parts };
}

/** `value` split at whitespace outside parentheses and `{…}` references. */
function words(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of value.trim()) {
    if (char === '(' || char === '{') depth += 1;
    else if (char === ')' || char === '}') depth -= 1;
    if (/\s/.test(char) && depth === 0) {
      if (current !== '') out.push(current);
      current = '';
    } else current += char;
  }
  if (current !== '') out.push(current);
  return out;
}

/**
 * CSS `box-shadow` (one shadow) as an effect Token's parts: `[inset] <x> <y> [<blur>
 * [<spread>]] <color>`, the color last (or first). `null` when the value is no box-shadow.
 */
export function readBoxShadow(value: string): Record<string, string> | null {
  let list = words(value);
  const inset = list.some((word) => word.toLowerCase() === 'inset');
  list = list.filter((word) => word.toLowerCase() !== 'inset');
  if (list.length < 3 || list.length > 5) return null;
  const colorFirst = /^(#|rgb|hsl|oklch|oklab|lab|lch|color\()/i.test(list[0]!);
  const color = colorFirst ? list[0]! : list[list.length - 1]!;
  const lengths = colorFirst ? list.slice(1) : list.slice(0, -1);
  if (
    lengths.some((word) => !/^(?:[+-]?[\d.]|\{)/.test(word)) ||
    /^[+-]?[\d.]/.test(color)
  )
    return null;
  const [x, y, radius = '0', spread = '0'] = lengths as [string, string];
  return {
    type: inset ? 'innerShadow' : 'dropShadow',
    color,
    x,
    y,
    radius,
    spread,
  };
}

function plainParts(token: CrystalToken): Record<string, string> | null {
  const value = token.value as {
    parts?: unknown;
    source?: unknown;
    modifier?: unknown;
  };
  if (
    token.description !== undefined ||
    value.source !== undefined ||
    value.modifier !== undefined ||
    value.parts === null ||
    typeof value.parts !== 'object' ||
    Array.isArray(value.parts)
  )
    return null;
  const parts = value.parts as Record<string, unknown>;
  return Object.values(parts).every((part) => typeof part === 'string')
    ? (parts as Record<string, string>)
    : null;
}

function typographyRule(name: string, parts: Record<string, string>): string {
  const declarations: string[] = [];
  const font =
    parts.fontSize !== undefined && parts.fontFamily !== undefined
      ? joinFont({
          ...(parts.fontWeight === undefined
            ? {}
            : { weight: parts.fontWeight }),
          size: parts.fontSize,
          ...(parts.lineHeight === undefined ||
          isUnitlessNumber(parts.lineHeight)
            ? {}
            : { lineHeight: parts.lineHeight }),
          family: parts.fontFamily,
        })
      : null;
  const inFont = new Set(
    font === null
      ? []
      : [
          'fontWeight',
          'fontSize',
          'fontFamily',
          ...(parts.lineHeight !== undefined &&
          isUnitlessNumber(parts.lineHeight)
            ? []
            : ['lineHeight']),
        ],
  );
  if (font !== null) declarations.push(`font: ${font};`);
  for (const [part, value] of Object.entries(parts)) {
    if (inFont.has(part)) continue;
    declarations.push(`${PROPERTY_OF_PART.get(part) ?? part}: ${value};`);
  }
  return `${name} { ${declarations.join(' ')} }`;
}

/**
 * A composite Token in the agent view's CSS (`<name> { … }` or `<name>: <box-shadow>;`),
 * or `null` when it has none that reads back to the same Token.
 */
export function printCompositeToken(
  name: string,
  token: CrystalToken,
): string | null {
  const parts = plainParts(token);
  if (parts === null) return null;
  if (token.type === 'typography') {
    const rule = typographyRule(name, parts);
    const open = NESTED_RULE.exec(rule);
    if (!open || /[\r\n<>]/.test(rule)) return null;
    const close = ruleEnd(rule, open[0].length);
    if (close !== rule.length - 1) return null;
    const back = readTypographyRule(rule.slice(open[0].length, close));
    return 'parts' in back &&
      sameCanonical(back.parts as CrystalAttrValue, parts as CrystalAttrValue)
      ? rule
      : null;
  }
  if (token.type === 'effect') {
    if (parts.type !== 'dropShadow' && parts.type !== 'innerShadow')
      return null;
    const shadow = [
      ...(parts.type === 'innerShadow' ? ['inset'] : []),
      parts.x,
      parts.y,
      parts.radius,
      ...(parts.spread === '0' ? [] : [parts.spread]),
      parts.color,
    ].join(' ');
    if (
      /[;\r\n<>"]/.test(shadow) ||
      scanTo(`${shadow};`, 0, false) !== shadow.length
    )
      return null;
    const back = readBoxShadow(shadow);
    return back !== null &&
      sameCanonical(back as CrystalAttrValue, parts as CrystalAttrValue)
      ? `${name}: ${shadow};`
      : null;
  }
  return null;
}
