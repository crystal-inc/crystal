// Design → code: carry the design's moves into the source.
//
// The design diff itself says how far a change reaches. When the designer
// moved EVERY attribute a literal decides, the literal changes. When they
// moved only some of them — one card's colour while the shared constant also
// paints two others — the change is not a literal edit: the code has to gain a
// new distinction it does not have yet, and that is structural work for an
// agent, handed over with the exact attributes and the constant involved.

import type { Contract } from './contract';
import { LiteralIndex, linesFor } from './anchor';
import { cssHex } from './color';
import type { Binding, Relation } from './derive';
import { isLayoutAttr } from './layout';
import { isBareZero, rewrite, scanLiterals, type Literal } from './literals';
import { differs, same, shownIn, type Item, type Report } from './check';
import type { LayerLook } from './look';
import { nodesOf } from './met';
import { SiteIndex } from './sites';
import { explains, literalValue, spell } from './spell';
import { unseenUses } from './usedBy';

export interface LiteralEdit {
  file: string;
  /** offsets of the literal in the sources the plan was made against */
  start: number;
  end: number;
  line: number;
  from: string;
  to: string;
  reason: string;
  /** the token the design changed, when this is its constant */
  token?: string;
  /** what the design says that token is now */
  tokenValue?: string;
  /** what the design says each layer it decides shows once it is written */
  intends: Array<{ node: string; attr: string; value: string | number }>;
  /**
   * Rules of the style sheets that use the constant and that the page does not
   * show now, so nothing was seen of what the change does to them. For a person
   * to read before it is written: `.mobile-bar (src/styles.css, line 3)`.
   */
  alsoUsedBy?: string[];
}

export interface AgentTask {
  node: string;
  attr: string;
  /** the token the design changed; `node` and `attr` name a layer that draws it */
  token?: string;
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

/** Attributes a design binds to a token; its other values stay as they are when one changes. */
const followsToken = (attr: string) =>
  attr === 'fill' || attr === 'radius' || isLayoutAttr(attr);

/** The task of a token the design changed: one, by the name of a layer that draws it. */
export function tokenTask(
  contract: Contract,
  path: string,
  to: string,
  why: string,
): AgentTask {
  const token = contract.tokens.find((t) => t.path === path);
  const layer = contract.bindings.find(
    (b) =>
      b.literal.id === token?.literal.id &&
      b.literal.seen === token.literal.seen,
  );
  return {
    node: layer?.node ?? Object.keys(contract.nodes)[0] ?? '',
    attr: layer?.attr ?? (token?.type === 'color' ? 'fill' : 'w'),
    token: path,
    from: token?.value,
    to,
    why,
  };
}

/** What carrying the design's moves into `sources` takes: constant edits, agent tasks, conflicts. */
export function planDesignToCode(
  contract: Contract,
  report: Report,
  sources: ReadonlyMap<string, string>,
): SyncPlan {
  const index = new LiteralIndex(sources, contract);
  const sites = new SiteIndex(sources);
  const shown = shownIn(report, report.frame);
  const unseenBy = unseenUses(sources, report.frame);
  const edits = new Map<string, LiteralEdit>();
  const agent: AgentTask[] = [];
  const conflicts = report.items.filter((i) => i.verdict === 'conflict');
  const designOf = new Map(report.items.map((i) => [`${i.node}|${i.attr}`, i]));
  const keyOf = (ref: Binding['literal']) => `${ref.id} ${ref.seen}`;
  const boundTo = (ref: Binding['literal']) =>
    contract.bindings.filter((b) => keyOf(b.literal) === keyOf(ref));
  const bindingsNow = contract.bindings.map((b) => ({
    ...b,
    now: index.relocate(b.literal),
  }));

  /**
   * A layer of the record `now` is in that shows something else than the
   * record says: the list moved, so the layers show other records than they did.
   */
  const strangerIn = (now: Literal) => {
    const [from, to] = index.recordOf(now);
    const strangers = bindingsNow.flatMap((b) => {
      if (b.now?.file !== now.file) return [];
      if (b.now.line < from || b.now.line > to) return [];
      const value = shown(b.node, b.attr);
      return value === undefined || explains(b.now, b.relation, value, sites)
        ? []
        : [{ value, raw: b.now.raw, attr: b.attr }];
    });
    // a text says best which entry it is
    return strangers.find((s) => s.attr === 'text') ?? strangers[0];
  };

  /** Why a text is more than what the page shows, so that another one may break something. */
  const alsoAKey = (now: Literal): string | null => {
    const receiver = sites.argumentOf(now);
    if (receiver)
      return `“${now.raw}” is handed to ${receiver}(…), which may know it by this text`;
    // copy between tags is only read; a string can be compared
    if (!now.quote) return null;
    for (const [file, text] of sources) {
      if (!text.includes(now.raw)) continue;
      const twin = scanLiterals(file, text).find(
        (l) =>
          l.kind === 'string' &&
          l.quote &&
          l.value === now.value &&
          l.id !== now.id &&
          // another text of the page that says the same is no key either
          !bindingsNow.some((b) => b.attr === 'text' && b.now?.id === l.id),
      );
      if (twin)
        return `“${now.raw}” also stands in ${file}, line ${twin.line}, so the code may tell things apart by it`;
    }
    return null;
  };

  /** The literal of a reference, and the text that makes it give the design's value. */
  const change = (
    ref: Contract['bindings'][number]['literal'],
    relation: Relation,
    design: string | number,
    current: string | number | undefined,
  ): { now: Literal; to: string } | { why: string } => {
    const now = index.relocate(ref);
    if (!now)
      return { why: 'the constant is no longer where the contract saw it' };
    const sameUnit =
      now.unit === ref.unit ||
      ((isBareZero(now) || isBareZero(ref)) &&
        [now.unit, ref.unit].every((u) => u === '' || u === 'px'));
    if (!sameUnit || !explains(now, relation, current, sites))
      return {
        why: `the constant is ${now.raw}${now.unit} now, and that is not what the code shows`,
      };
    const other = strangerIn(now);
    if (other)
      return {
        why: `the code shows ${other.value} where its record says ${other.raw}: the list moved, and this layer shows another entry than it did`,
      };
    if (now.kind === 'string') {
      if (String(design).includes('\n') && !String(current).includes('\n'))
        return {
          why: 'the text has several paragraphs now, and the constant is one line of text',
        };
      const key = alsoAKey(now);
      if (key) return { why: key };
    }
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
  const want = (
    now: Literal,
    to: string,
    reason: string,
    intends: LiteralEdit['intends'],
    token?: Pick<LiteralEdit, 'token' | 'tokenValue'>,
  ): string | null => {
    const prev = edits.get(now.id);
    // two sizes that are the same size here are one change
    const agrees = intends.every((i) =>
      prev?.intends.every(
        (p) => typeof p.value !== typeof i.value || same(p.value, i.value),
      ),
    );
    if (prev && prev.to !== to && !agrees)
      return `two design changes want ${now.raw} to become both ${prev.to} and ${to}`;
    const unseen = prev ? (prev.alsoUsedBy ?? []) : unseenBy(now);
    edits.set(now.id, {
      file: now.file,
      line: now.line,
      from: now.raw,
      to: prev?.to ?? to,
      reason: prev?.reason ?? reason,
      ...(token ??
        (prev?.token
          ? { token: prev.token, tokenValue: prev.tokenValue }
          : {})),
      start: now.start,
      end: now.end,
      intends: [
        ...(prev?.intends ?? []),
        ...intends.filter(
          (i) =>
            !prev?.intends.some((p) => p.node === i.node && p.attr === i.attr),
        ),
      ],
      ...(unseen.length > 0 ? { alsoUsedBy: unseen } : {}),
    });
    return null;
  };
  const decidesAlso = (kept: string[]) =>
    `the constant also decides ${kept.slice(0, 3).join(', ')}${
      kept.length > 3 ? ' and more' : ''
    }, which the design kept or cannot show; the code needs a new distinction`;
  const nameOf = (b: Binding) => `${b.node}.${b.attr}`;

  // tokens the designer changed: a token IS its constant, unless a layer that
  // drew it was given another value of its own
  const byToken = new Map<string, string>();
  for (const t of report.tokens) {
    const { design } = t;
    if (design === undefined || same(design, t.base) || !differs(t)) continue;
    const tok = contract.tokens.find((x) => x.path === t.path)!;
    const drawing = boundTo(tok.literal);
    const size = parseFloat(design);
    const intends = drawing.map((b) => ({
      node: b.node,
      attr: b.attr,
      value:
        tok.type === 'color'
          ? design
          : b.relation.kind === 'equals'
            ? size
            : b.relation.offset + b.relation.coefficient * size,
      // whether the design draws the token there, and so says the value moved
      follows: b.token === t.path && followsToken(b.attr),
    }));
    const kept = intends.filter((i) => {
      const drawn = designOf.get(`${i.node}|${i.attr}`)?.design;
      return i.follows && drawn !== undefined && !same(drawn, i.value);
    });
    const done =
      t.verdict === 'conflict'
        ? { why: `the code changed it too, to ${t.code}` }
        : change(tok.literal, { kind: 'equals' }, design, t.code);
    const err =
      'why' in done
        ? done.why
        : kept.length > 0
          ? decidesAlso(kept.map((i) => `${i.node}.${i.attr}`))
          : want(
              done.now,
              done.to,
              `token ${t.path}`,
              intends.map(({ node, attr, value }) => ({ node, attr, value })),
              { token: t.path, tokenValue: design },
            );
    // a layer that has the conflict says it itself
    const told = conflicts.some((c) =>
      drawing.some((b) => b.node === c.node && b.attr === c.attr),
    );
    if (err && !(t.verdict === 'conflict' && told))
      agent.push(tokenTask(contract, t.path, design, err));
    else if ('to' in done) byToken.set(keyOf(tok.literal), done.to);
  }

  for (const item of report.items) {
    const gone =
      item.verdict === 'missing' &&
      item.design !== undefined &&
      !same(item.design, item.base);
    if (item.verdict !== 'design-ahead' && !gone) continue;
    const binding = contract.bindings.find(
      (b) => b.node === item.node && b.attr === item.attr,
    );
    const hand = (why: string, literal?: string) =>
      agent.push({
        node: item.node,
        attr: item.attr,
        from: item.code ?? item.base,
        to: item.design,
        ...(literal ? { literal } : {}),
        why,
      });
    if (gone) {
      hand(
        'the program does not show this layer now, so nothing says what decides it',
      );
      continue;
    }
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
    if ('to' in done && byToken.get(keyOf(binding.literal)) === done.to)
      continue;
    const at = `${binding.literal.file}:${binding.literal.line} ${binding.literal.raw}`;
    // a layer that took a value of its own let go of the token: the constant is
    // the token's, and everything else that uses it did not ask for this
    if (binding.token && followsToken(item.attr)) {
      const drawn = report.tokens.find((t) => t.path === binding.token)?.design;
      const token = drawn && (cssHex(drawn) ?? parseFloat(drawn));
      // it still draws its token, and that one has its own edit or task
      if (drawn && [drawn, token].some((v) => same(item.design, v))) continue;
      hand(
        `the design gave this layer ${item.design} of its own instead of the token ${binding.token}; the constant belongs to the token`,
        at,
      );
      continue;
    }
    // the intent is local to the attributes the designer changed. An attribute
    // the report does not compare counts as kept: nothing says the design moved
    // it too
    const kept = [
      ...boundTo(binding.literal)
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
      hand(decidesAlso(kept), at);
      continue;
    }
    const err =
      'why' in done
        ? done.why
        : want(done.now, done.to, `${item.node}.${item.attr}`, [
            { node: item.node, attr: item.attr, value: item.design! },
          ]);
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
 * both now show the same way (`agreed`, or `ok`) becomes the agreed state, and
 * so does what else both changed (`Report.met`). Every binding follows its
 * literal to where it is in `sources` now. What still differs, or the design
 * does not state now, keeps its old agreed value, so it is still reported.
 */
export function reagree(
  contract: Contract,
  report: Report,
  sources: ReadonlyMap<string, string>,
): Contract {
  const index = new LiteralIndex(sources, contract);
  const { layers: met, values } = report.met;
  // what is gone on both sides leaves the contract
  const gone = new Set(Object.keys(met).filter((id) => met[id] === null));
  const dead = new Set(nodesOf(report.nodes, gone));
  const kept = <T>(of: Readonly<Record<string, T>>) =>
    Object.entries(of).filter(([node]) => !dead.has(node));
  const lost = new Set([...dead].map((node) => report.nodes[node]!.frameKey));
  const nodes = Object.fromEntries(
    kept(report.nodes).map(([node, info]) => [
      node,
      info.children?.some((key) => lost.has(key))
        ? { ...info, children: info.children.filter((key) => !lost.has(key)) }
        : info,
    ]),
  );
  const assertions: Contract['assertions'] = {};
  for (const [node, attrs] of kept(contract.assertions))
    assertions[node] = { ...attrs };
  for (const item of report.items) {
    // a size that only results from a layout is agreed by the code alone. Nothing
    // else is that the design does not state: its layer may be back tomorrow,
    // saying what was agreed on, and must not pass for a change then
    const byCode = item.verdict === 'code-ahead' && item.laidOut;
    if ((item.verdict !== 'agreed' && !byCode) || item.code === undefined)
      continue;
    const attrs = assertions[item.node];
    // what else both changed (`met`) is no value to compare
    if (attrs && item.attr in attrs) attrs[item.attr] = item.code;
  }
  for (const [node, now] of Object.entries(values))
    for (const [attr, value] of Object.entries(now)) {
      if (value === undefined) delete assertions[node]?.[attr];
      else if (assertions[node]) assertions[node][attr] = value;
    }
  const follow = (
    ref: Contract['bindings'][number]['literal'],
  ): Contract['bindings'][number]['literal'] => {
    // one that is not found stays as it was last seen, and is looked for there
    const now = index.relocate(ref);
    const place = now && index.placeOf(now);
    if (!place) return ref;
    const { slot: _, ...rest } = ref;
    return {
      ...rest,
      id: now.id,
      line: now.line,
      col: now.col,
      raw: now.raw,
      unit: now.unit,
      ...place,
    };
  };
  const agreedTokens = new Map(
    report.tokens
      .filter((t) => t.verdict === 'agreed' && t.code !== undefined)
      .map((t) => [t.path, t.code!]),
  );
  const bindings = contract.bindings
    .filter(({ node, attr }) => {
      const now = values[node];
      return (
        !dead.has(node) && !(now && attr in now && now[attr] === undefined)
      );
    })
    .map((b) => ({ ...b, literal: follow(b.literal) }));
  const tokens = contract.tokens.map((t) => ({
    ...t,
    value: agreedTokens.get(t.path) ?? t.value,
    literal: follow(t.literal),
  }));
  return {
    ...contract,
    nodes,
    components: contract.components.map((c) => ({
      ...c,
      instances: c.instances.filter((id) => !gone.has(id)),
    })),
    assertions,
    layers: Object.fromEntries(
      Object.entries({ ...contract.layers, ...met }).filter(
        (entry): entry is [string, LayerLook] => entry[1] !== null,
      ),
    ),
    bindings,
    tokens,
    lines: linesFor(
      [...bindings, ...tokens].map((x) => x.literal),
      contract.lines,
      sources,
    ),
  };
}

export function formatPlan(p: SyncPlan): string {
  const out: string[] = [];
  for (const e of p.edits)
    out.push(`  edit ${e.file}:${e.line}  ${e.from} → ${e.to}   (${e.reason})`);
  for (const a of p.agent)
    out.push(
      `  agent ${a.token ? `token ${a.token}` : `${a.node}.${a.attr}`}: ${a.from} → ${a.to}${a.literal ? `  [${a.literal}]` : ''}\n        ${a.why}`,
    );
  for (const c of p.conflicts)
    out.push(
      `  conflict ${c.node}.${c.attr}: design ${c.design}, code ${c.code}`,
    );
  return out.join('\n');
}
