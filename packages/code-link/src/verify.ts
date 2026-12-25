// Seeing a change work before it is written.
//
// The plan is worked out from evidence about a program that ran earlier. Before
// it reaches the user's files it is tried on a private copy: an edit is good
// when the layers it is for show what the design says, and nothing else on the
// page moved. An edit that is not good is not written; it becomes a task that
// says what else it did. A good edit does not fall with a bad one, and the good
// ones have been seen running together.
//
// Some of a page moves by itself: a clock, a random greeting, data that comes
// from the network. What differs between two looks at the SAME program is that,
// and counts neither for nor against an edit.

import { same, shownIn } from './check';
import { cssHex } from './color';
import type { Instrumented } from './channel';
import type { Contract } from './contract';
import {
  differences,
  observables,
  staysRound,
  type Frame,
  type FrameNode,
  type PaintValue,
} from './frame';
import { isLayoutAttr } from './layout';
import { instrumentAtTier, type LinkHost } from './link';
import { CaptureBusyError, CaptureCancelledError } from './probe';
import {
  applyEdits,
  type AgentTask,
  type LiteralEdit,
  type SyncPlan,
} from './sync';
import { pageScript } from './web';

export interface RefusedEdit {
  edit: LiteralEdit;
  /** what the copy showed instead, for people */
  why: string;
}

export interface VerifiedPlan {
  /** `edits`: only those seen to work, together; each refused one is a task in `agent` */
  plan: SyncPlan;
  refused: RefusedEdit[];
  /**
   * The running copy with `plan.edits` in it, on the channel at the contract's
   * tier. Null when the plan had no edits: then none was started.
   */
  copy: {
    url: string;
    inst: Instrumented;
    frame: Frame;
    sources: ReadonlyMap<string, string>;
  } | null;
}

/** Most copies started for one plan; what is still in doubt after them is refused. */
const MOST_RUNS = 32;

// ---- what a page shows, in words

const WORDS: Record<string, string> = {
  fill: 'the background',
  color: 'the text colour',
  radius: 'the corner radius',
  stroke: 'the border colour',
  strokeWidth: 'the border width',
  opacity: 'the opacity',
  fontSize: 'the text size',
  fontWeight: 'the text weight',
  fontFamily: 'the font',
  lineHeight: 'the line height',
  text: 'the text',
  x: 'the position',
  y: 'the position',
  w: 'the width',
  h: 'the height',
  gap: 'the gap',
  'padding.top': 'the top padding',
  'padding.right': 'the right padding',
  'padding.bottom': 'the bottom padding',
  'padding.left': 'the left padding',
};

const quoted = (text: string) =>
  `“${text.length > 40 ? `${text.slice(0, 39)}…` : text}”`;

/** A node as a person would point at it: by its text, or by the text in it. */
function nameNode(frame: Frame, key: string, prop?: string): string {
  const own = frame.nodes.find((n) => n.key === key);
  const inside = frame.nodes.find((n) => n.text && n.key.startsWith(`${key}/`));
  if (own?.text)
    return !prop ||
      prop === 'text' ||
      prop === 'color' ||
      prop.startsWith('font')
      ? quoted(own.text)
      : `the box of ${quoted(own.text)}`;
  if (inside) return `the box around ${quoted(inside.text!)}`;
  return own ? `a box without text (${own.role})` : 'a box';
}

const nameValue = (v: PaintValue | undefined) =>
  v === undefined
    ? 'nothing'
    : typeof v === 'number'
      ? String(Math.round(v * 100) / 100)
      : (cssHex(v) ?? quoted(v));

const nameEdit = (e: LiteralEdit) =>
  `${e.from} in ${e.file}, line ${e.line}, to ${e.to}`;
const nameEdits = (edits: readonly LiteralEdit[]) =>
  edits.length === 1
    ? `changing ${nameEdit(edits[0]!)}`
    : `these ${edits.length} changes together`;

// ---- the verdict

const childrenKey = (parent: string) => `${parent}|children`;

/** What moves by itself: everything two looks at one program do not agree on. */
function noiseBetween(a: Frame, b: Frame): string[] {
  const kids = (f: Frame) => {
    const by = new Map<string, string[]>();
    for (const n of f.nodes)
      if (n.parent) by.set(n.parent, [...(by.get(n.parent) ?? []), n.key]);
    return by;
  };
  const [ka, kb] = [kids(a), kids(b)];
  return [
    ...differences(a, b),
    ...[...new Set([...ka.keys(), ...kb.keys()])]
      .filter((p) => String(ka.get(p)) !== String(kb.get(p)))
      .map(childrenKey),
  ];
}

/** Attributes whose change lays the page out again. */
const laysOut = (attr: string) =>
  isLayoutAttr(attr) ||
  ['text', 'fontSize', 'fontWeight', 'fontFamily', 'w', 'h'].includes(attr);

/** Observables that hold a colour. */
const COLOURS = new Set(['fill', 'color', 'stroke']);

interface Judgement {
  /** edits whose own layers do not show what the design says */
  missed: RefusedEdit[];
  /** colours that came along with a token they are mixed from: observable → what it shows */
  mixed: Map<string, PaintValue | undefined>;
  /** what moved that none of the edits is for */
  stray: string | null;
}

function judge(
  contract: Contract,
  edits: readonly LiteralEdit[],
  before: Frame,
  after: Frame,
  unstable: ReadonlySet<string>,
  known: ReadonlyMap<string, PaintValue | undefined> = new Map(),
): Judgement {
  // a token is one value for all that draws it, the layers a design does not have
  // and the colours mixed from it included
  const tokens = edits.filter((e) => e.token);
  const [seenBefore, seenAfter] = [observables(before), observables(after)];
  const changed = differences(before, after).filter((o) => !unstable.has(o));
  const draws = (e: LiteralEdit, obs: string) => {
    const is = (shown: PaintValue | undefined, spelled: string) =>
      typeof shown === 'number'
        ? Math.abs(shown - parseFloat(spelled)) < 0.01
        : cssHex(shown) !== null && cssHex(shown) === cssHex(spelled);
    return is(seenBefore.get(obs), e.from) && is(seenAfter.get(obs), e.to);
  };
  const was = shownIn(contract, before);
  const now = shownIn(contract, after);
  const missed: RefusedEdit[] = [];
  const mixed: Judgement['mixed'] = new Map();
  const intended = new Set<string>();
  const resized = new Set<string>();
  for (const edit of edits) {
    let seen = false;
    for (const { node, attr, value } of edit.intends) {
      const info = contract.nodes[node];
      const key = info?.frameKey ?? '';
      intended.add(
        `${key}|${attr === 'fill' && info?.tag === 'Text' ? 'color' : attr}`,
      );
      if (attr === 'fontSize') resized.add(key);
      // a layer the page did not show before the edit says nothing about it
      if (was(node, attr) === undefined) continue;
      seen = true;
      const shows = now(node, attr);
      if (same(shows, value) || missed.some((m) => m.edit === edit)) continue;
      const name = `${WORDS[attr] ?? attr} of ${nameNode(before, key, attr)}`;
      missed.push({
        edit,
        why:
          shows === undefined
            ? `after changing ${nameEdit(edit)}, ${name} is not shown any more`
            : `after changing ${nameEdit(edit)}, ${name} is ${nameValue(shows)}, not ${nameValue(value)}`,
      });
    }
    if (!seen && !(edit.token && changed.some((obs) => draws(edit, obs))))
      missed.push({
        edit,
        why: `the page shows none of the layers that changing ${nameEdit(edit)} is for`,
      });
  }

  const doing = nameEdits(edits);
  const error = after.errors?.find((e) => !before.errors?.includes(e));
  if (error)
    return {
      missed,
      mixed,
      stray: `${doing} makes the program fail: ${error}`,
    };

  const byKey = (f: Frame) => new Map(f.nodes.map((n) => [n.key, n]));
  const [nodesBefore, nodesAfter] = [byKey(before), byKey(after)];
  const movesByItself = (n: FrameNode) => {
    for (let p = n.parent; p; p = nodesBefore.get(p)?.parent ?? null)
      if (unstable.has(childrenKey(p))) return true;
    return false;
  };
  for (const [these, others, frame, verb] of [
    [nodesBefore, nodesAfter, before, 'removed'],
    [nodesAfter, nodesBefore, after, 'added'],
  ] as const)
    for (const n of these.values())
      if (!others.has(n.key) && !movesByItself(n))
        return {
          missed,
          mixed,
          stray: `${doing} also ${verb} ${nameNode(frame, n.key)}`,
        };

  const relaid = edits.some((e) => e.intends.some((i) => laysOut(i.attr)));
  for (const obs of changed) {
    if (intended.has(obs)) continue;
    const at = obs.lastIndexOf('|');
    const [key, prop] = [obs.slice(0, at), obs.slice(at + 1)];
    if (!nodesBefore.has(key) || !nodesAfter.has(key)) continue;
    const box = ['x', 'y', 'w', 'h'].includes(prop);
    if (relaid && box) continue;
    if (prop === 'lineHeight' && resized.has(key)) continue;
    const [a, b] = [seenBefore.get(obs), seenAfter.get(obs)];
    if (
      typeof a === 'number' &&
      typeof b === 'number' &&
      Math.abs(a - b) < 0.02
    )
      continue;
    if (
      relaid &&
      prop === 'radius' &&
      staysRound(nodesBefore.get(key)!, nodesAfter.get(key)!)
    )
      continue;
    if (tokens.some((e) => draws(e, obs))) continue;
    if (known.has(obs) && known.get(obs) === b) continue;
    if (COLOURS.has(prop) && tokens.length === edits.length) {
      mixed.set(obs, b);
      continue;
    }
    const name = `${WORDS[prop] ?? prop} of ${nameNode(before, key, prop)}`;
    return {
      missed,
      mixed,
      stray:
        prop === 'x' || prop === 'y'
          ? `${doing} also moved ${nameNode(before, key, prop)}`
          : `${doing} also changed ${name} from ${nameValue(a)} to ${nameValue(b)}`,
    };
  }

  // a space another constant decides stays, however the page is laid out again
  const meant = new Set(
    edits.flatMap((e) => e.intends.map((i) => `${i.node}|${i.attr}`)),
  );
  for (const { node, attr } of contract.bindings) {
    if (!isLayoutAttr(attr) || meant.has(`${node}|${attr}`)) continue;
    const [a, b] = [was(node, attr), now(node, attr)];
    if (a === undefined || b === undefined || same(a, b)) continue;
    const key = contract.nodes[node]!.frameKey;
    if (['x', 'y', 'w', 'h'].some((edge) => unstable.has(`${key}|${edge}`)))
      continue;
    return {
      missed,
      mixed,
      stray: `${doing} also changed ${WORDS[attr]} of ${nameNode(before, key, attr)} from ${nameValue(a)} to ${nameValue(b)}`,
    };
  }
  return { missed, mixed, stray: null };
}

/**
 * Which of `edits`, all of them in the program that showed `after`, did what the
 * design says and nothing else. When something moved that none of them is for,
 * nothing says which one did it, so none is accepted: try fewer at a time.
 */
export function judgeEdits(
  contract: Contract,
  edits: readonly LiteralEdit[],
  before: Frame,
  after: Frame,
  unstable: ReadonlySet<string> = new Set(contract.unstable),
): { accepted: LiteralEdit[]; refused: RefusedEdit[] } {
  const { missed, stray } = judge(contract, edits, before, after, unstable);
  const refused = edits.flatMap((edit) => {
    const own = missed.find((m) => m.edit === edit);
    return own ? [own] : stray ? [{ edit, why: stray }] : [];
  });
  return {
    accepted: edits.filter((e) => !refused.some((r) => r.edit === e)),
    refused,
  };
}

// ---- trying a plan

const cannotLook = (e: unknown) =>
  e instanceof CaptureBusyError || e instanceof CaptureCancelledError;

/**
 * `plan` with only the edits seen to work on a private copy, before any of it is
 * written. `current` is what the project says and shows now, captured at the
 * contract's tier. Every copy started here replaces the one before it; the last
 * one holds exactly the accepted edits (`copy`).
 *
 * Rejects with `CaptureBusyError` or `CaptureCancelledError` when the host could
 * not look: then nothing is known, and nothing may be written.
 */
export async function verifyPlan(
  contract: Contract,
  plan: SyncPlan,
  current: { sources: ReadonlyMap<string, string>; frame: Frame },
  host: Pick<LinkHost, 'start' | 'capture'>,
  onStep?: (step: string) => void,
): Promise<VerifiedPlan> {
  if (plan.edits.length === 0) return { plan, refused: [], copy: null };

  interface Run extends NonNullable<VerifiedPlan['copy']> {
    edits: readonly LiteralEdit[];
  }
  const look = (copy: Pick<Run, 'url' | 'inst'>) =>
    host.capture(copy.url, pageScript(copy.inst.meta, new Map()));
  let last: Run | null = null;
  let runs = 0;
  const run = async (edits: readonly LiteralEdit[]): Promise<Run> => {
    runs++;
    last = null;
    const edited = applyEdits(current.sources, [...edits]);
    const sources = new Map([...current.sources, ...edited]);
    const inst = instrumentAtTier(sources, contract.channelTier);
    // an edited file the channel does not touch is written over as well
    const url = await host.start(new Map([...edited, ...inst.files]));
    const frame = await look({ url, inst });
    last = { url, inst, frame, sources, edits };
    return last;
  };

  const unstable = new Set(contract.unstable);
  /** what the accepted tokens mix, so it is no stranger beside other edits */
  const mixed = new Map<string, PaintValue | undefined>();
  let before = current.frame;
  const learn = (a: Frame, b: Frame) => {
    for (const obs of noiseBetween(a, b)) unstable.add(obs);
  };
  /** Looks at the same programs again, to know what moves by itself. */
  const measureNoise = async (tried: Run) => {
    onStep?.('Checking what moves on the page by itself');
    learn(tried.frame, await look(tried));
    if (isClean(judgeRun(tried))) return;
    const plain = await run([]);
    learn(before, plain.frame);
    learn(plain.frame, await look(plain));
    before = plain.frame;
  };
  const judgeRun = (r: Run) =>
    judge(contract, r.edits, before, r.frame, unstable, mixed);
  const isClean = (j: Judgement) => !j.stray && j.missed.length === 0;

  const refused: RefusedEdit[] = [];
  let measured = false;
  const tryOut = async (edits: readonly LiteralEdit[]): Promise<Judgement> => {
    let tried: Run;
    try {
      tried = await run(edits);
    } catch (e) {
      if (cannotLook(e)) throw e;
      return {
        missed: [],
        mixed: new Map(),
        stray: `the project does not run after ${nameEdits(edits)}: ${String((e as Error).message ?? e).slice(0, 200)}`,
      };
    }
    let judged = judgeRun(tried);
    if (!isClean(judged) && !measured) {
      measured = true;
      await measureNoise(tried);
      judged = judgeRun(tried);
    }
    return judged;
  };
  /** The edits of `edits` that work, seen together. */
  const settle = async (
    edits: readonly LiteralEdit[],
  ): Promise<readonly LiteralEdit[]> => {
    if (edits.length === 0) return edits;
    if (runs >= MOST_RUNS) {
      for (const edit of edits)
        refused.push({
          edit,
          why: 'too many changes of this plan moved something else to try each of them',
        });
      return [];
    }
    const judged = await tryOut(edits);
    const { missed, stray } = judged;
    if (missed.length > 0) {
      refused.push(...missed);
      return settle(edits.filter((e) => !missed.some((m) => m.edit === e)));
    }
    if (!stray) {
      for (const [obs, value] of judged.mixed) mixed.set(obs, value);
      return edits;
    }
    if (edits.length === 1) {
      refused.push({ edit: edits[0]!, why: stray });
      return [];
    }
    onStep?.('Looking for the change that moved something else');
    // tokens apart from the rest: only alone do they show what they mix
    const tokens = edits.filter((e) => e.token);
    const half = Math.ceil(edits.length / 2);
    const [first, second] =
      tokens.length > 0 && tokens.length < edits.length
        ? [tokens, edits.filter((e) => !e.token)]
        : [edits.slice(0, half), edits.slice(half)];
    const left = await settle(first);
    const right = await settle(second);
    if (left.length === 0 || right.length === 0) return [...left, ...right];
    const together = await tryOut([...left, ...right]);
    if (isClean(together)) return [...left, ...right];
    for (const edit of right)
      refused.push({
        edit,
        why:
          together.missed.find((m) => m.edit === edit)?.why ??
          together.stray ??
          together.missed[0]!.why,
      });
    return left;
  };

  onStep?.('Trying the changes on a private copy');
  let accepted = await settle(plan.edits);
  // the last copy is the accepted plan, and has been judged as a whole
  const isLast = (edits: readonly LiteralEdit[]) =>
    last !== null &&
    last.edits.length === edits.length &&
    last.edits.every((e) => edits.includes(e));
  if (!isLast(accepted) && accepted.length > 0) {
    const again = await tryOut(accepted);
    if (!isClean(again)) {
      for (const edit of accepted)
        refused.push({
          edit,
          why: again.stray ?? again.missed[0]!.why,
        });
      accepted = [];
    }
  }
  if (!isLast(accepted)) await run(accepted);
  const { url, inst, frame, sources } = last! as Run;

  const shown = shownIn(contract, frame);
  const was = shownIn(contract, current.frame);
  const tasks = refused.flatMap(({ edit, why }): AgentTask[] =>
    (edit.token ? edit.intends.slice(0, 1) : edit.intends).map(
      ({ node, attr, value }) => ({
        node,
        attr,
        ...(edit.token ? { token: edit.token } : {}),
        from: was(node, attr),
        to: value,
        literal: `${edit.file}:${edit.line} ${edit.from}`,
        why,
      }),
    ),
  );
  return {
    plan: {
      ...plan,
      edits: plan.edits.filter((e) => accepted.includes(e)),
      agent: [
        // a size that came out right with the edits needs nobody any more
        ...plan.agent.filter(
          (t) =>
            t.token || t.to === undefined || !same(shown(t.node, t.attr), t.to),
        ),
        ...tasks,
      ],
    },
    refused,
    copy: { url, inst, frame, sources },
  };
}
