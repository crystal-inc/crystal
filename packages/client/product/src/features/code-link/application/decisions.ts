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

/** The conflicts of `report` on the attributes that show the token. */
function drawnBy(contract: Contract, report: Report, path: string): Item[] {
  const bound = new Set(
    contract.bindings.filter((b) => b.token === path).map((b) => keyOf(b)),
  );
  return report.items.filter(
    (i) => i.verdict === 'conflict' && bound.has(keyOf(i)),
  );
}

/** `decisions` with one more; a token is settled for every layer that shows it. */
export function decide(
  contract: Contract,
  report: Report,
  decisions: readonly Decision[],
  on: Conflict,
  keep: Side,
): Decision[] {
  const settled =
    'path' in on ? [on, ...drawnBy(contract, report, on.path)] : [on];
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
 * A token joins once no layer that shows it is still a conflict.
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
  return {
    ...settled,
    tokens: report.tokens.map((t) =>
      kept.has(keyOf(t)) && !drawnBy(contract, settled, t.path).length
        ? ahead(t)
        : t,
    ),
    violations: items.filter(differs),
  };
}

/** Whether the design still wants `value`; a layer has a size as a number, its token as `22px`. */
const asksFor = ({ design }: Conflict, value: AgentTask['to']): boolean =>
  same(design, value) ||
  (typeof value === 'number' && same(parseFloat(String(design)), value));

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
  // the canvas may have no layer that shows a token any more: then the token says it
  const asked = planned.filter((t) =>
    [rows.get(keyOf(t)), rows.get(taskKey(t))].some(
      (row) => row && differs(row) && asksFor(row, t.to),
    ),
  );
  const known = new Set(asked.map(taskKey));
  const { agent } = planDesignToCode(
    contract,
    keptForDesign(contract, report, decisions),
    sources,
  );
  return [...asked, ...agent.filter((t) => !known.has(taskKey(t)))];
}
