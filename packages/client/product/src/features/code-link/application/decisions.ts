// What a person settled of the conflicts between a design and its code. A
// decision is about the two values they saw: once either changed, it says
// nothing any more. One value may be shared (a constant paints several layers,
// a component or a token draws them), so a decision can wait for the others
// that share it, and is kept until the conflict is gone.

import {
  same,
  type Item,
  type Report,
  type TokenItem,
} from '@repo/code-link/check';
import type { Contract } from '@repo/code-link/contract';
import { planDesignToCode, type AgentTask } from '@repo/code-link/sync';
import type { ProjectChanges } from './projectChanges';

export type Conflict = Item | TokenItem;
export type Side = 'design' | 'code';

export interface Decision {
  /** the conflict as the person saw it */
  readonly on: Conflict;
  readonly keep: Side;
}

const tokenKey = (path: string) => `{${path}}`;

/** Names what a conflict, a binding, a token or an agent's task is about. */
export function keyOf(
  x:
    | { readonly path: string }
    | { readonly node: string; readonly attr: string },
): string {
  if ('path' in x) return tokenKey(x.path);
  return x.node === '(token)' ? tokenKey(x.attr) : `${x.node}|${x.attr}`;
}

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
  const now = new Map(
    [...report.items, ...report.tokens]
      .filter((c) => c.verdict === 'conflict')
      .map((c) => [keyOf(c), c]),
  );
  return decisions.filter(({ on }) => {
    const current = now.get(keyOf(on));
    return (
      current && same(current.design, on.design) && same(current.code, on.code)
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
    violations: items.filter(
      (i) => i.verdict !== 'ok' && i.verdict !== 'agreed',
    ),
  };
}

/** The design's changes no constant can make, as the canvas and the code compare in `changes`. */
export function agentTasks(
  contract: Contract,
  { report, sources }: ProjectChanges,
  decisions: readonly Decision[],
): AgentTask[] {
  return planDesignToCode(
    contract,
    keptForDesign(contract, report, decisions),
    sources,
  ).agent;
}
