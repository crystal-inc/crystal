// Design → code: carry the design's moves into the source.
//
// The design diff itself says how far a change reaches. When the designer
// moved EVERY attribute a literal decides, the literal changes. When they
// moved only some of them — one card's colour while the shared constant also
// paints two others — the change is not a literal edit: the code has to gain a
// new distinction it does not have yet, and that is structural work for an
// agent, handed over with the exact attributes and the constant involved.

import type { Contract } from './contract';
import { agreedSources, LiteralIndex } from './anchor';
import type { Relation } from './derive';
import { rewrite, type Literal } from './literals';
import { same, type Item, type Report } from './check';
import { SiteIndex } from './sites';
import { explains, literalValue, spell } from './spell';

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
  const index = new LiteralIndex(sources, contract.sources);
  const sites = new SiteIndex(sources);
  const edits = new Map<string, LiteralEdit>();
  const agent: AgentTask[] = [];
  const conflicts = report.items.filter((i) => i.verdict === 'conflict');
  const designOf = new Map(report.items.map((i) => [`${i.node}|${i.attr}`, i]));
  const boundTo = (literalId: string) =>
    contract.bindings.filter((b) => b.literal.id === literalId);

  /** The literal of a reference, and the text that makes it give the design's value. */
  const change = (
    ref: Contract['bindings'][number]['literal'],
    relation: Relation,
    design: string | number,
    shown: string | number | undefined,
  ): { now: Literal; to: string } | { why: string } => {
    const now = index.relocate(ref);
    if (!now)
      return { why: 'the constant is no longer where the contract saw it' };
    if (!explains(now, relation, shown, sites))
      return {
        why: `the constant is ${now.raw} now, and that is not what the code shows`,
      };
    const value = literalValue(now, relation, design);
    if (value === null)
      return { why: `${now.raw} cannot be changed to give ${design}` };
    const to = spell(now, value, sources.get(now.file)!, sites);
    if (to === null)
      return {
        why: `${design} cannot be written safely in place of ${now.raw}`,
      };
    return { now, to };
  };
  const want = (now: Literal, to: string, reason: string): string | null => {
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
  const decidesAlso = (kept: string[]) =>
    `the constant also decides ${kept.slice(0, 3).join(', ')}${
      kept.length > 3 ? ' and more' : ''
    }, which the design kept or cannot show; the code needs a new distinction`;
  const nameOf = (b: Contract['bindings'][number]) => `${b.node}.${b.attr}`;

  // tokens the designer changed: a token IS its constant, unless a layer that
  // drew it was given another value of its own
  const byToken = new Map<string, string>();
  for (const t of report.tokens.filter((t) => t.verdict === 'design-ahead')) {
    const tok = contract.tokens.find((x) => x.path === t.path)!;
    const design = t.design!;
    const done = change(tok.literal, { kind: 'equals' }, design, t.code);
    const kept = boundTo(tok.literal.id).filter((b) => {
      const drawn = designOf.get(`${b.node}|${b.attr}`)?.design;
      return (
        (b.attr === 'fill' || b.attr === 'radius') &&
        drawn !== undefined &&
        !same(drawn, b.attr === 'radius' ? parseFloat(design) : design)
      );
    });
    const err =
      'why' in done
        ? done.why
        : kept.length > 0
          ? decidesAlso(kept.map(nameOf))
          : want(done.now, done.to, `token ${t.path}`);
    if (err)
      agent.push({
        node: '(token)',
        attr: t.path,
        from: t.base,
        to: design,
        why: err,
      });
    else if ('to' in done) byToken.set(tok.literal.id, done.to);
  }

  for (const item of report.items.filter((i) => i.verdict === 'design-ahead')) {
    const binding = contract.bindings.find(
      (b) => b.node === item.node && b.attr === item.attr,
    );
    const hand = (why: string, literal?: string) =>
      agent.push({
        node: item.node,
        attr: item.attr,
        from: item.code,
        to: item.design,
        ...(literal ? { literal } : {}),
        why,
      });
    if (!binding) {
      hand(
        'no constant decides this attribute; it comes from layout or computation',
      );
      continue;
    }
    const done = change(
      binding.literal,
      binding.relation,
      item.design!,
      item.code,
    );
    // the layer follows its token, and the token's constant is already changed
    if ('to' in done && byToken.get(binding.literal.id) === done.to) continue;
    // if this literal is a token the designer did not touch, but they changed a
    // bound attribute, the intent is local to the attributes they changed. An
    // attribute the report does not compare (a gap, a padding) counts as kept:
    // nothing says the design moved it too
    const kept = [
      ...boundTo(binding.literal.id)
        .filter((b) => {
          const it = designOf.get(`${b.node}|${b.attr}`);
          return !(
            it?.verdict === 'design-ahead' && same(it.design, item.design)
          );
        })
        .map(nameOf),
      ...(binding.literal.alsoDecides ?? []),
    ];
    if (kept.length > 0) {
      hand(
        decidesAlso(kept),
        `${binding.literal.file}:${binding.literal.line} ${binding.literal.raw}`,
      );
      continue;
    }
    const err =
      'why' in done
        ? done.why
        : want(done.now, done.to, `${item.node}.${item.attr}`);
    if (err) hand(err);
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
  const index = new LiteralIndex(sources, contract.sources);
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
  const follow = (
    ref: Contract['bindings'][number]['literal'],
  ): Contract['bindings'][number]['literal'] => {
    // a file that was not read this time is not a file that changed
    if (ref.lost || !sources.has(ref.file)) return ref;
    const now = index.relocate(ref);
    return now
      ? {
          ...ref,
          id: now.id,
          line: now.line,
          col: now.col,
          raw: now.raw,
          unit: now.unit,
          context: now.context,
        }
      : { ...ref, lost: true };
  };
  const agreedTokens = new Map(
    report.tokens
      .filter((t) => t.verdict === 'agreed' && t.code !== undefined)
      .map((t) => [t.path, t.code!]),
  );
  const bindings = contract.bindings.map((b) => ({
    ...b,
    literal: follow(b.literal),
  }));
  return {
    ...contract,
    assertions,
    bindings,
    // references and the texts they point into move together
    sources: {
      ...Object.fromEntries(
        Object.entries(contract.sources ?? {}).filter(
          ([file]) => !sources.has(file),
        ),
      ),
      ...agreedSources(
        bindings.map((b) => b.literal.file),
        sources,
      ),
    },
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
