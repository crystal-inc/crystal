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
