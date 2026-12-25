import { same, type Item, type Report } from '@repo/code-link/check';
import type { Contract } from '@repo/code-link/contract';
import { designFollowsCode } from '@repo/code-link/follow';
import type { CrystalDocument } from '@repo/crystal-format';
import { keyOf, type Conflict, type Decision } from './decisions';
import { designClaims } from './designClaims';

/**
 * The design with the conflicts kept for the code carried in, and nothing else.
 *
 * The canvas keeps some values in one place for several layers: a token, or the
 * component behind its instances. Such a value moves only when every layer that
 * would move with it was kept for the same code value; until then the decision
 * is `held`. A layer that shows a token follows through the token and is never
 * cut loose from it.
 */
export function followDecisions(
  design: CrystalDocument,
  contract: Contract,
  report: Report,
  decisions: readonly Decision[],
): { readonly document: CrystalDocument; readonly held: readonly Conflict[] } {
  const kept = new Set(
    decisions.filter((d) => d.keep === 'code').map((d) => keyOf(d.on)),
  );
  const items = report.items.filter((i) => kept.has(keyOf(i)));
  const tokenOf = new Map(
    contract.bindings.flatMap((b) => (b.token ? [[keyOf(b), b.token]] : [])),
  );
  const shown = new Set(items.map((i) => tokenOf.get(keyOf(i))));
  const tokens = report.tokens.filter(
    (t) =>
      t.verdict === 'conflict' && (kept.has(keyOf(t)) || shown.has(t.path)),
  );

  let document = design;
  let claims = designClaims(design, contract);
  const valueOf = (from: typeof claims, c: Conflict) =>
    'path' in c ? from.tokens.get(c.path) : from.values.get(c.node)?.[c.attr];
  const mayFollow = (c: Conflict) =>
    kept.has(keyOf(c)) ||
    c.verdict === 'code-ahead' ||
    ('path' in c && shown.has(c.path));
  /** Takes the change in, unless it moves something nobody kept for the code. */
  const follow = (moved: Pick<Report, 'items' | 'tokens'>): boolean => {
    const next = designFollowsCode(document, contract, { ...report, ...moved });
    const after = designClaims(next, contract);
    for (const c of [...report.items, ...report.tokens]) {
      const value = valueOf(after, c);
      if (same(valueOf(claims, c), value)) continue;
      if (!mayFollow(c) || !same(value, c.code)) return false;
    }
    document = next;
    claims = after;
    return true;
  };

  const held: Conflict[] = [];
  const heldTokens = new Set<string>();
  for (const token of tokens)
    if (!follow({ items: [], tokens: [{ ...token, verdict: 'code-ahead' }] })) {
      heldTokens.add(token.path);
      if (kept.has(keyOf(token))) held.push(token);
    }
  const reached = (item: Item) => same(valueOf(claims, item), item.code);
  for (const item of items) {
    if (reached(item)) continue;
    const waits = heldTokens.has(tokenOf.get(keyOf(item)) ?? '');
    if (
      waits ||
      !follow({ tokens: [], items: [{ ...item, verdict: 'code-ahead' }] }) ||
      !reached(item)
    )
      held.push(item);
  }
  return { document, held };
}
