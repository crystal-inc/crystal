// What a person settled of the conflicts between a design and its code. A
// decision is about the two values they saw: once either changed, it says
// nothing any more. One value may be shared (a constant paints several layers,
// a component or a token draws them), so a decision can wait for the others
// that share it, and is kept until the conflict is gone.

import {
  differs,
  same,
  type Item,
  type Report,
  type TokenItem,
} from '@repo/code-link/check';
import type { Contract } from '@repo/code-link/contract';
import { planDesignToCode, type AgentTask } from '@repo/code-link/sync';
import type { ProjectChanges } from './compareProject';

export type Conflict = Item | TokenItem;
export type Side = 'design' | 'code';

export interface Decision {
  /** the conflict as the person saw it */
  readonly on: Conflict;
  readonly keep: Side;
}

const tokenKey = (path: string) => `{${path}}`;

/** Names what a conflict, a binding or a token is about. */
export const keyOf = (
  x:
    | { readonly path: string }
    | { readonly node: string; readonly attr: string },
): string => ('path' in x ? tokenKey(x.path) : `${x.node}|${x.attr}`);

/** The same for an agent's task: one about a token also names a layer that shows it. */
export const taskKey = (t: AgentTask): string =>
  t.token ? tokenKey(t.token) : keyOf(t);

/** Every attribute and token of a report, by what it is about. */
export const rowsOf = (report: Report): Map<string, Conflict> =>
  new Map([...report.items, ...report.tokens].map((c) => [keyOf(c), c]));

/** Whether a layer shows what its token says, not a value of its own; a token has a size as `22px`. */
const showsToken = ({ design }: Item, token: TokenItem): boolean =>
  same(design, token.design) || same(design, parseFloat(String(token.design)));

/**
 * The token each attribute shows, by what it is about. A layer that was given a
 * value of its own is bound to the token in the contract and shows it no more.
 */
export function tokensShown(
  contract: Contract,
  report: Report,
): Map<string, string> {
  const items = new Map(report.items.map((i) => [keyOf(i), i]));
  const tokens = new Map(report.tokens.map((t) => [t.path, t]));
  return new Map(
    contract.bindings.flatMap((b) => {
      const item = items.get(keyOf(b));
      const token = b.token ? tokens.get(b.token) : undefined;
      return item && token && showsToken(item, token)
        ? [[keyOf(b), token.path] as const]
        : [];
    }),
  );
}

/** The conflicts of `report` on the attributes bound to the token, whatever they show. */
function boundTo(contract: Contract, report: Report, path: string): Item[] {
  const bound = new Set(
    contract.bindings.filter((b) => b.token === path).map((b) => keyOf(b)),
  );
  return report.items.filter(
    (i) => i.verdict === 'conflict' && bound.has(keyOf(i)),
  );
}

/**
 * `decisions` with one more. A token is settled for every layer that shows it;
 * a layer with a value of its own stays a conflict of its own.
 */
export function decide(
  contract: Contract,
  report: Report,
  decisions: readonly Decision[],
  on: Conflict,
  keep: Side,
): Decision[] {
  const shown = tokensShown(contract, report);
  const settled =
    'path' in on
      ? [
          on,
          ...boundTo(contract, report, on.path).filter(
            (i) => shown.get(keyOf(i)) === on.path,
          ),
        ]
      : [on];
  const keys = new Set(settled.map((c) => keyOf(c)));
  return [
    ...decisions.filter((d) => !keys.has(keyOf(d.on))),
    ...settled.map((conflict) => ({ on: conflict, keep })),
  ];
}

/** The decisions whose conflict is still the one the person saw. */
export function standing(
  report: Report,
  decisions: readonly Decision[],
): Decision[] {
  const now = rowsOf(report);
  return decisions.filter(({ on }) => {
    const current = now.get(keyOf(on));
    return (
      current?.verdict === 'conflict' &&
      same(current.design, on.design) &&
      same(current.code, on.code)
    );
  });
}

/**
 * The report with every conflict kept for the design as a change of the design.
 * The constant a layer shows through a token is the token's: the token joins
 * when the design was kept for it or for a layer that shows it, once no layer
 * bound to it is still a conflict.
 */
export function keptForDesign(
  contract: Contract,
  report: Report,
  decisions: readonly Decision[],
): Report {
  const kept = new Set(
    standing(report, decisions)
      .filter((d) => d.keep === 'design')
      .map((d) => keyOf(d.on)),
  );
  const ahead = <T extends Conflict>(c: T): T => ({
    ...c,
    verdict: 'design-ahead',
  });
  const items = report.items.map((i) => (kept.has(keyOf(i)) ? ahead(i) : i));
  const settled = { ...report, items };
  const shown = tokensShown(contract, report);
  const joins = (t: TokenItem) =>
    t.verdict === 'conflict' &&
    (kept.has(keyOf(t)) ||
      [...kept].some((about) => shown.get(about) === t.path)) &&
    !boundTo(contract, settled, t.path).length;
  return {
    ...settled,
    tokens: report.tokens.map((t) => (joins(t) ? ahead(t) : t)),
    violations: items.filter(differs),
  };
}

/**
 * The design's changes no constant can make, as the canvas and the code compare
 * in `changes`. `planned` is work known from before, such as an edit a private
 * copy showed to do something else: it stays while the canvas asks for that value.
 */
export function agentTasks(
  contract: Contract,
  { report, sources }: ProjectChanges,
  decisions: readonly Decision[],
  planned: readonly AgentTask[] = [],
): AgentTask[] {
  const rows = rowsOf(report);
  const asked = planned.filter((t) => {
    const row = rows.get(taskKey(t));
    return row && differs(row) && same(row.design, t.to);
  });
  const known = new Set(asked.map(taskKey));
  const { agent } = planDesignToCode(
    contract,
    keptForDesign(contract, report, decisions),
    sources,
  );
  return [...asked, ...agent.filter((t) => !known.has(taskKey(t)))];
}
