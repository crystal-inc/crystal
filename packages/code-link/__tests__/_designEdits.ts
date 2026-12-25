import { parse, print, type CrystalToken } from '@repo/crystal-format';

/** The design text with one token moved, the way an edit in the editor writes it. */
export function withToken(text: string, path: string, source: string): string {
  const { doc, ok } = parse(text, { mode: 'strict' });
  if (!ok) throw new Error('design does not parse');
  let found = false;
  const tokenSets = doc.tokenSets.map((set) => ({
    ...set,
    tokens: set.tokens.map((t): CrystalToken => {
      if (t.path !== path || !('source' in t.value) || 'parts' in t.value)
        return t;
      found = true;
      // a primitive token: only its source moves, its type stays
      return { ...t, value: { ...t.value, source } as CrystalToken['value'] };
    }),
  }));
  if (!found) throw new Error(`no token ${path}`);
  return print({ ...doc, tokenSets });
}

/** The text with its first part from `open` through `close` changed; the text itself when it has none. */
export function withPart(
  text: string,
  open: string,
  close: string,
  change: (part: string) => string,
): string {
  const from = text.indexOf(open);
  const last = from < 0 ? -1 : text.indexOf(close, from + open.length);
  if (last < 0) return text;
  const to = last + close.length;
  return text.slice(0, from) + change(text.slice(from, to)) + text.slice(to);
}

/** A layer's line with this fill, bound to no token. */
export const withOwnFill = (line: string, fill: string): string =>
  withPart(
    withPart(line, ' fill={[', ']}', () => ` fill=${fill}`),
    ' bind={{',
    '}}}',
    () => '',
  );
