// Provenance by perturbation.
//
// To learn which constant in the source determines which visible property,
// we do not read the program — we ASK it. Nudge a set of literals, run the
// program, and compare what it shows with the baseline. A set that changes
// nothing is cleared at once; a set that changes something is split until
// each influential literal stands alone, and its column of the program's
// Jacobian (visible property ← literal) is read off directly.
//
// The method needs exactly two things from a platform: a way to rewrite a
// literal (universal across languages) and a way to capture the output (one
// boundary per platform). It needs no debug info, no framework hooks, and it
// sees through any amount of indirection — themes, props, CSS variables,
// reactive stores, code generation — because it measures cause and effect
// rather than tracing a path.

import { packedHex } from './color';
import {
  formatColor,
  formatNumber,
  formatNumberLike,
  rewrite,
  scanLiterals,
  type Literal,
} from './literals';
import {
  observables,
  structureSignature,
  type Frame,
  type PaintValue,
} from './frame';

export interface Effect {
  obs: string;
  before: PaintValue;
  after: PaintValue;
}

export type LiteralRole =
  | { kind: 'inert' }
  | { kind: 'visual'; effects: Effect[] }
  | { kind: 'structural'; reason: string }
  /** no run answered: nothing is known about what it decides */
  | { kind: 'unmeasured'; reason: string };

export interface ProvenanceMap {
  baseline: Frame;
  literals: Literal[];
  roles: Map<string, LiteralRole>;
  /**
   * Properties that differ between identical runs of the unmodified program
   * (an iframe loading at its own pace, a size measured before a font arrives).
   * They are the app's own noise: never attributed to a literal.
   */
  unstable: Set<string>;
  runs: number;
  ms: number;
}

/** The value of a property a frame does not have (a fill that is not painted). */
export const ABSENT = 'none';

export function perturb(l: Literal): string {
  switch (l.kind) {
    case 'number': {
      const v = l.value as number;
      // in CSS a unitless zero is the only valid unitless length: nudging it
      // must stay a valid value, or the property silently falls back and the
      // probe measures the fallback instead of the literal
      if (l.region === 'css' && l.unit === '' && v === 0) return '1px';
      if (Number.isInteger(v)) return formatNumberLike(v + 1, l.raw);
      return formatNumber(v + Math.max(0.01, Math.abs(v) * 0.05));
    }
    case 'color': {
      const rgb = l.value as number;
      const ch = (s: number) => {
        const c = (rgb >> s) & 255;
        return (c > 247 ? c - 7 : c + 7) << s;
      };
      // it keeps its alpha, so its spelling can always hold it
      return formatColor(packedHex(ch(16) | ch(8) | ch(0), l.alpha), l)!;
    }
    case 'string':
      return 'Zq' + l.value;
    case 'symbol':
      // ablation: the program without this one name
      return '';
  }
}

/**
 * The host gave up waiting for a free capture: the program was not run. It
 * says nothing about the program, so it is never a verdict on a literal.
 */
export class CaptureBusyError extends Error {
  override readonly name = 'CaptureBusyError';
}

/** The run was called off. Everything stops and nothing measured so far is answered. */
export class CaptureCancelledError extends Error {
  override readonly name = 'CaptureCancelledError';
}

/**
 * Runs of a program. A run that rejects with `CaptureBusyError` measured
 * nothing; `CaptureCancelledError` ends the probe; any other rejection is the
 * program failing with these literals.
 */
export interface Execution {
  /** the program as it is */
  baseline: () => Promise<Frame>;
  /** the program with these literals nudged (see `perturb`) */
  run: (set: Literal[]) => Promise<Frame>;
}

export interface ProbeOptions {
  /** how many runs may be in flight at once (default 6) */
  concurrency?: number;
  /** extra runs of the unmodified program that measure its noise floor (default 2) */
  noiseRuns?: number;
  log?: (msg: string) => void;
  /** probe only these literals (default: every literal found) */
  only?: (l: Literal) => boolean;
}

/**
 * The sources of a run with these literals nudged: the rewrite a host that
 * runs by REBUILDING applies before it starts the project.
 */
export function nudgedSources(
  texts: ReadonlyMap<string, string>,
  set: readonly Literal[],
): Map<string, string> {
  const byFile = new Map<
    string,
    Array<{ start: number; end: number; text: string }>
  >();
  for (const l of set)
    byFile.set(l.file, [
      ...(byFile.get(l.file) ?? []),
      { start: l.start, end: l.end, text: perturb(l) },
    ]);
  const out = new Map<string, string>();
  for (const [f, edits] of byFile) out.set(f, rewrite(texts.get(f)!, edits));
  return out;
}

/**
 * Probe a program. `sources` are its source texts (path → text); `exec` runs
 * it — by rebuilding with `nudgedSources`, or through the override channel.
 */
export async function probe(
  sources: ReadonlyMap<string, string>,
  exec: Execution,
  opts: ProbeOptions = {},
): Promise<ProvenanceMap> {
  const t0 = performance.now();
  const log = opts.log ?? (() => {});
  const literals = [...sources]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([f, t]) => scanLiterals(f, t).filter(opts.only ?? (() => true)));
  const baseline = await exec.baseline();
  const baseSig = structureSignature(baseline);
  const baseObs = observables(baseline);
  let runs = 1;
  // The noise floor: the unmodified program, run again. Whatever moves here
  // moves on its own, and would otherwise be credited to every literal probed.
  const unstable = new Set<string>();
  for (let i = 0; i < (opts.noiseRuns ?? 2); i++) {
    runs++;
    const again = await exec.baseline();
    if (structureSignature(again) !== baseSig) continue;
    const againObs = observables(again);
    for (const k of new Set([...baseObs.keys(), ...againObs.keys()])) {
      const b = baseObs.get(k) ?? ABSENT;
      const v = againObs.get(k) ?? ABSENT;
      if (
        typeof b === 'number' && typeof v === 'number'
          ? Math.abs(b - v) > 1e-6
          : b !== v
      )
        unstable.add(k);
    }
  }
  if (unstable.size)
    log(
      `noise floor: ${unstable.size} properties move between identical runs; they are not attributed`,
    );

  const limit = opts.concurrency ?? 6;
  let active = 0;
  let cancelled: CaptureCancelledError | null = null;
  const waiters: Array<() => void> = [];
  const slot = async <T>(fn: () => Promise<T>): Promise<T> => {
    while (active >= limit) await new Promise<void>((r) => waiters.push(r));
    active++;
    try {
      if (cancelled) throw cancelled;
      return await fn();
    } catch (e) {
      if (e instanceof CaptureCancelledError) cancelled = e;
      throw e;
    } finally {
      active--;
      waiters.shift()?.();
    }
  };

  type Outcome = {
    broken: string | null;
    effects: Effect[];
    unmeasured?: string;
  };
  const test = (set: Literal[]): Promise<Outcome> =>
    slot(async () => {
      // A broken outcome is confirmed by independent runs before it is
      // believed: calling a literal structural is a claim about the program,
      // and a dev server that failed to boot under load (measured: an empty
      // mount point, twice in a row, in roughly one probe in five) must not
      // make it. A genuinely structural literal fails every time.
      let frame: Frame | null = null;
      let broken = '';
      for (let attempt = 0; attempt < 3 && frame === null; attempt++) {
        runs++;
        try {
          const f = await exec.run(set);
          if (structureSignature(f) === baseSig) frame = f;
          else {
            const got = new Set(f.nodes.map((n) => n.key));
            const lost = baseline.nodes
              .filter((n) => !got.has(n.key))
              .map((n) => n.key);
            broken = `output structure changed (${baseline.nodes.length}→${f.nodes.length} nodes${lost.length ? `, lost ${lost[0]}` : ''})${f.errors ? ` [${f.errors[0]}]` : ''}`;
          }
        } catch (e) {
          if (e instanceof CaptureCancelledError) throw e;
          if (e instanceof CaptureBusyError)
            return { broken: null, effects: [], unmeasured: e.message };
          broken = `run failed: ${String((e as Error).message).split('\n')[0]}`;
        }
      }
      if (frame === null) return { broken, effects: [] };
      const effects: Effect[] = [];
      // over BOTH frames' properties: a fill or radius that disappears (or
      // appears) is an effect as much as one that changes value
      const afterObs = observables(frame);
      for (const k of new Set([...baseObs.keys(), ...afterObs.keys()])) {
        if (unstable.has(k)) continue;
        const before = baseObs.get(k) ?? ABSENT;
        const after = afterObs.get(k) ?? ABSENT;
        if (
          typeof before === 'number' && typeof after === 'number'
            ? Math.abs(before - after) > 1e-6
            : before !== after
        ) {
          effects.push({ obs: k, before, after });
        }
      }
      return { broken: null, effects };
    });

  const roles = new Map<string, LiteralRole>();
  const solve = async (set: Literal[], known?: Outcome): Promise<void> => {
    const r = known ?? (await test(set));
    if (r.unmeasured !== undefined) {
      for (const l of set)
        roles.set(l.id, { kind: 'unmeasured', reason: r.unmeasured });
      log(`${set.length} literals not measured: ${r.unmeasured}`);
      return;
    }
    if (!r.broken && r.effects.length === 0) {
      for (const l of set) roles.set(l.id, { kind: 'inert' });
      return;
    }
    const [only] = set;
    if (set.length === 1 && only) {
      roles.set(
        only.id,
        r.broken
          ? { kind: 'structural', reason: r.broken }
          : { kind: 'visual', effects: r.effects },
      );
      log(
        `${only.file}:${only.line} ${only.raw} → ${r.broken ?? r.effects.length + ' effects'}`,
      );
      return;
    }
    const mid = set.length >> 1;
    await Promise.all([solve(set.slice(0, mid)), solve(set.slice(mid))]);
  };

  // Kinds are probed separately so a broken string cannot mask a colour, and
  // groups start small enough that the first level already runs in parallel.
  const groups: Literal[][] = [];
  for (const kind of ['color', 'number', 'string', 'symbol'] as const) {
    const ofKind = literals.filter((l) => l.kind === kind);
    for (let i = 0; i < ofKind.length; i += 8)
      groups.push(ofKind.slice(i, i + 8));
  }
  await Promise.all(groups.map((g) => solve(g)));
  return {
    baseline,
    literals,
    roles,
    unstable,
    runs,
    ms: performance.now() - t0,
  };
}
