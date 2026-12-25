// A small linked project written by hand: which literal decides which
// attribute, what the program shows, and what the design says now. The check
// and the plan are the real ones.

import { agreedLines, LiteralIndex, type Agreed } from '../src/anchor';
import { check, type Report } from '../src/check';
import { CONTRACT_VERSION, type Contract } from '../src/contract';
import type { Binding, LiteralRef } from '../src/derive';
import type { Frame } from '../src/frame';
import { scanLiterals, type Literal } from '../src/literals';
import { planDesignToCode, type SyncPlan } from '../src/sync';

/** The reference a contract holds to a literal of `sources`. */
export function refTo(
  sources: ReadonlyMap<string, string>,
  l: Literal,
  index = new LiteralIndex(sources),
): LiteralRef {
  const { id, file, line, col, raw, unit, kind } = l;
  return { id, file, line, col, raw, unit, kind, ...index.placeOf(l)! };
}

/** What a contract over `sources` remembers for these references. */
export function agreedOn(
  sources: ReadonlyMap<string, string>,
  refs: readonly LiteralRef[],
): Agreed {
  return {
    lines: agreedLines(sources.keys(), sources),
    bindings: refs.map((literal) => ({ literal })),
    tokens: [],
  };
}

type Values = Record<string, Record<string, string | number>>;

export interface Linked {
  sources: ReadonlyMap<string, string>;
  bindings: Array<{
    node: string;
    attr: string;
    file: string;
    literal: (l: Literal) => boolean;
    relation?: Binding['relation'];
    token?: string;
  }>;
  /** what the program shows, and what the design and the code agreed on */
  shows: Values;
  /** design attributes that moved */
  design: Values;
  tokens?: Array<{
    path: string;
    type: 'color' | 'dimension';
    value: string;
    /** the token's value in the design now */
    design?: string;
  }>;
}

export function linkedContract(l: Linked): Contract {
  const index = new LiteralIndex(l.sources);
  const refOf = (b: Linked['bindings'][number]): Binding['literal'] => {
    const found = scanLiterals(b.file, l.sources.get(b.file)!).find(b.literal);
    if (!found) throw new Error(`no literal for ${b.node}.${b.attr}`);
    return refTo(l.sources, found, index);
  };
  const bindings = l.bindings.map((b) => ({
    node: b.node,
    attr: b.attr,
    literal: refOf(b),
    relation: b.relation ?? { kind: 'equals' as const },
    ...(b.token ? { token: b.token } : {}),
  }));
  return {
    version: CONTRACT_VERSION,
    boundary: 'test',
    viewport: { w: 800, h: 600 },
    nodes: Object.fromEntries(
      Object.entries(l.shows).map(([id, v]) => [
        id,
        { frameKey: id, tag: v.text === undefined ? 'Frame' : 'Text' },
      ]),
    ),
    bindings,
    lines: agreedLines(l.sources.keys(), l.sources),
    tokens: (l.tokens ?? []).map((t) => ({
      path: t.path,
      type: t.type,
      value: t.value,
      literal: bindings.find((b) => b.token === t.path)!.literal,
    })),
    components: [],
    assertions: l.shows,
    layers: {},
    tokenSets: {},
    unstable: [],
    unbound: [],
  };
}

function frameOf(shows: Values): Frame {
  return {
    boundary: 'test',
    viewport: { w: 800, h: 600 },
    nodes: Object.entries(shows).map(([key, v]) => {
      const { text, fill, w, h, ...paint } = v;
      return {
        key,
        parent: null,
        role: 'div',
        box: { x: 0, y: 0, w: Number(w ?? 0), h: Number(h ?? 0) },
        paint: {
          ...paint,
          ...(fill === undefined
            ? {}
            : { [text === undefined ? 'fill' : 'color']: fill }),
        },
        ...(text === undefined ? {} : { text: String(text) }),
      };
    }),
  };
}

export function linkedPlan(l: Linked): {
  contract: Contract;
  report: Report;
  plan: SyncPlan;
} {
  const contract = linkedContract(l);
  const values = new Map(
    Object.entries(l.shows).map(([id, v]) => [id, { ...v, ...l.design[id] }]),
  );
  const tokens = new Map(
    (l.tokens ?? []).map((t) => [t.path, t.design ?? t.value]),
  );
  const report = check(
    contract,
    { values, tokens },
    frameOf(l.shows),
    l.sources,
  );
  return {
    contract,
    report,
    plan: planDesignToCode(contract, report, l.sources),
  };
}
