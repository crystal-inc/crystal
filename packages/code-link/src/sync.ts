// Design → code: carry the design's moves into the source.
//
// The design diff itself says how far a change reaches. When the designer
// moved EVERY attribute a literal decides, the literal changes. When they
// moved only some of them — one card's colour while the shared constant also
// paints two others — the change is not a literal edit: the code has to gain a
// new distinction it does not have yet, and that is structural work for an
// agent, handed over with the exact attributes and the constant involved.

import type { Contract } from './contract';
import { LiteralIndex } from './anchor';
import { formatHex, formatNumber, rewrite } from './literals';
import { same, type Item, type Report } from './check';

export interface LiteralEdit {
  file: string;
  /** offsets of the literal in the sources the plan was made against */
  start: number;
  end: number;
  line: number;
  from: string;
  to: string;
  reason: string;
}

export interface AgentTask {
  node: string;
  attr: string;
  from: string | number | undefined;
  to: string | number | undefined;
  why: string;
  literal?: string;
}

export interface SyncPlan {
  edits: LiteralEdit[];
  agent: AgentTask[];
  conflicts: Item[];
}

/** What carrying the design's moves into `sources` takes: constant edits, agent tasks, conflicts. */
export function planDesignToCode(
  contract: Contract,
  report: Report,
  sources: ReadonlyMap<string, string>,
): SyncPlan {
  const index = new LiteralIndex(sources);
  const edits = new Map<string, LiteralEdit>();
  const agent: AgentTask[] = [];
  const conflicts = report.items.filter((i) => i.verdict === 'conflict');
  const designOf = new Map(report.items.map((i) => [`${i.node}|${i.attr}`, i]));

  const want = (
    litRef: Contract['bindings'][number]['literal'],
    to: string,
    reason: string,
  ): string | null => {
    const now = index.relocate(litRef);
    if (!now) return 'the constant is no longer where the contract saw it';
    const prev = edits.get(now.id);
    if (prev && prev.to !== to)
      return `two design changes want ${now.raw} to become both ${prev.to} and ${to}`;
    edits.set(now.id, {
      file: now.file,
      line: now.line,
      from: now.raw,
      to,
      reason,
      start: now.start,
      end: now.end,
    });
    return null;
  };

  // tokens the designer changed: a token IS its constant
  for (const t of report.tokens.filter((t) => t.verdict === 'design-ahead')) {
    const tok = contract.tokens.find((x) => x.path === t.path)!;
    const to =
      tok.type === 'color'
        ? formatHex(parseInt(t.design!.slice(1, 7), 16), tok.literal.raw)
        : formatNumber(parseFloat(t.design!));
    const err = want(tok.literal, to, `token ${t.path}`);
    if (err)
      agent.push({
        node: '(token)',
        attr: t.path,
        from: t.base,
        to: t.design,
        why: err,
      });
  }

  for (const item of report.items.filter((i) => i.verdict === 'design-ahead')) {
    const binding = contract.bindings.find(
      (b) => b.node === item.node && b.attr === item.attr,
    );
    if (!binding) {
      agent.push({
        node: item.node,
        attr: item.attr,
        from: item.code,
        to: item.design,
        why: 'no constant decides this attribute; it comes from layout or computation',
      });
      continue;
    }
    // if this literal is a token the designer did not touch, but they changed a
    // bound attribute, the intent is local to the attributes they changed
    const siblings = contract.bindings.filter(
      (b) => b.literal.id === binding.literal.id,
    );
    const untouched = siblings.filter((b) => {
      const it = designOf.get(`${b.node}|${b.attr}`);
      return (
        it && !(it.verdict === 'design-ahead' && same(it.design, item.design))
      );
    });
    if (untouched.length > 0) {
      agent.push({
        node: item.node,
        attr: item.attr,
        from: item.code,
        to: item.design,
        literal: `${binding.literal.file}:${binding.literal.line} ${binding.literal.raw}`,
        why: `the constant also decides ${untouched.length} attribute(s) the design kept (${untouched
          .slice(0, 3)
          .map((u) => `${u.node}.${u.attr}`)
          .join(', ')}); the code needs a new distinction`,
      });
      continue;
    }
    let to: string;
    if (binding.relation.kind === 'equals') {
      to =
        binding.literal.kind === 'color'
          ? formatHex(
              parseInt(String(item.design).slice(1, 7), 16),
              binding.literal.raw,
            )
          : String(item.design);
    } else {
      const v =
        (Number(item.design) - binding.relation.offset) /
        binding.relation.coefficient;
      if (!Number.isFinite(v)) {
        agent.push({
          node: item.node,
          attr: item.attr,
          from: item.code,
          to: item.design,
          why: 'not reachable by the constant',
        });
        continue;
      }
      to = formatNumber(Math.round(v * 100) / 100);
    }
    const err = want(binding.literal, to, `${item.node}.${item.attr}`);
    if (err)
      agent.push({
        node: item.node,
        attr: item.attr,
        from: item.code,
        to: item.design,
        why: err,
      });
  }
  return { edits: [...edits.values()], agent, conflicts };
}

/** The sources with the plan's constant edits applied (only the files it touches). */
export function applyEdits(
  sources: ReadonlyMap<string, string>,
  edits: SyncPlan['edits'],
): Map<string, string> {
  const byFile = new Map<
    string,
    Array<{ start: number; end: number; text: string }>
  >();
  for (const e of edits)
    byFile.set(e.file, [
      ...(byFile.get(e.file) ?? []),
      { start: e.start, end: e.end, text: e.to },
    ]);
  const out = new Map<string, string>();
  for (const [file, list] of byFile)
    out.set(file, rewrite(sources.get(file)!, list));
  return out;
}

/**
 * The contract after design and code met again: every attribute and token
 * both now show the same way (`agreed`, or `ok`) becomes the agreed state,
 * and every binding follows its literal to where it is in `sources` now. What
 * still differs keeps its old agreed value, so it is still reported.
 */
export function reagree(
  contract: Contract,
  report: Report,
  sources: ReadonlyMap<string, string>,
): Contract {
  const index = new LiteralIndex(sources);
  const assertions: Contract['assertions'] = {};
  for (const [node, attrs] of Object.entries(contract.assertions))
    assertions[node] = { ...attrs };
  for (const item of report.items) {
    // a value the design makes no claim about (a size the component's layout
    // gives an instance's layer) is agreed by the code alone
    const unclaimed =
      item.verdict === 'code-ahead' && item.design === undefined;
    if ((item.verdict !== 'agreed' && !unclaimed) || item.code === undefined)
      continue;
    const attrs = assertions[item.node];
    if (attrs) attrs[item.attr] = item.code;
  }
  const follow = (ref: Contract['bindings'][number]['literal']) => {
    const now = index.relocate(ref);
    return now
      ? {
          ...ref,
          line: now.line,
          col: now.col,
          raw: now.raw,
          unit: now.unit,
          context: now.context,
        }
      : ref;
  };
  const agreedTokens = new Map(
    report.tokens
      .filter((t) => t.verdict === 'agreed' && t.code !== undefined)
      .map((t) => [t.path, t.code!]),
  );
  return {
    ...contract,
    assertions,
    bindings: contract.bindings.map((b) => ({
      ...b,
      literal: follow(b.literal),
    })),
    tokens: contract.tokens.map((t) => ({
      ...t,
      value: agreedTokens.get(t.path) ?? t.value,
      literal: follow(t.literal),
    })),
  };
}

export function formatPlan(p: SyncPlan): string {
  const out: string[] = [];
  for (const e of p.edits)
    out.push(`  edit ${e.file}:${e.line}  ${e.from} → ${e.to}   (${e.reason})`);
  for (const a of p.agent)
    out.push(
      `  agent ${a.node}.${a.attr}: ${a.from} → ${a.to}${a.literal ? `  [${a.literal}]` : ''}\n        ${a.why}`,
    );
  for (const c of p.conflicts)
    out.push(
      `  conflict ${c.node}.${c.attr}: design ${c.design}, code ${c.code}`,
    );
  return out.join('\n');
}
