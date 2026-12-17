// Mapping a project through the override channel.
//
// The host can run a private copy of the project with some files written
// over it, and capture what a copy shows under a page script. With that:
//
// 1. a plain copy gives the reference frame, run twice for its noise floor;
// 2. literals are put on the channel at the widest tier whose instrumented
//    copy, with no override, shows exactly the reference frame — a tier that
//    changes the program is dropped for a narrower one, never trusted;
// 3. the probe runs through that one instrumented copy: every run is a page
//    load with a different override table, never a rebuild.

import { observables, type Frame } from './frame';
import { scanLiterals, type Literal } from './literals';
import { CHANNEL_TIERS, instrument, type Instrumented } from './channel';
import { perturb, probe, type ProvenanceMap } from './probe';
import { pageScript } from './web';

export interface LinkHost {
  /** Run a private copy of the project with `files` written over it; answers where it shows. */
  start(files: ReadonlyMap<string, string>): Promise<string>;
  /** What the copy at `url` shows when `script` runs first in its page. */
  capture(url: string, script: string): Promise<Frame>;
  /** How many captures may be in flight at once. */
  readonly concurrency: number;
}

export interface LinkMap {
  map: ProvenanceMap;
  /** the tier the channel runs at, or null when no tier kept the program as it was */
  tier: string | null;
  inst: Instrumented;
  url: string;
  /** literals left off the channel at this tier: not mapped */
  unmapped: number;
  log: string[];
}

/** Properties that differ between two frames, ignoring the noise floor. */
function differences(
  a: Frame,
  b: Frame,
  unstable: ReadonlySet<string>,
): string[] {
  const oa = observables(a);
  const ob = observables(b);
  const out: string[] = [];
  for (const k of new Set([...oa.keys(), ...ob.keys()])) {
    if (unstable.has(k)) continue;
    if (oa.get(k) !== ob.get(k)) out.push(k);
  }
  return out;
}

/**
 * The project on the live channel at a tier (`CHANNEL_TIERS` name): every
 * literal that tier admits becomes a lookup. With no tier, or one this version
 * does not know, the copy is the program as it is.
 */
export function instrumentAtTier(
  sources: ReadonlyMap<string, string>,
  tier: string | null | undefined,
): Instrumented {
  const admits = CHANNEL_TIERS.find((t) => t.name === tier)?.admits;
  const lits = admits
    ? [...sources].flatMap(([f, t]) =>
        scanLiterals(f, t).filter((l) => admits(l, t)),
      )
    : [];
  return instrument(new Map(sources), lits);
}

export async function mapThroughChannel(
  sources: ReadonlyMap<string, string>,
  host: LinkHost,
  opts: { noiseRuns?: number; onStep?: (step: string) => void } = {},
): Promise<LinkMap> {
  const log: string[] = [];
  const step = (s: string) => {
    log.push(s);
    opts.onStep?.(s);
  };
  const empty = new Map<string, string>();
  step('Starting a private copy of the project');
  const plainUrl = await host.start(empty);
  const reference = await host.capture(plainUrl, pageScript(new Map(), empty));
  const unstable = new Set<string>();
  for (let i = 0; i < (opts.noiseRuns ?? 2); i++) {
    const again = await host.capture(plainUrl, pageScript(new Map(), empty));
    for (const k of differences(reference, again, new Set())) unstable.add(k);
  }
  const all: Literal[] = [];
  for (const [f, t] of sources) all.push(...scanLiterals(f, t));
  for (const tier of CHANNEL_TIERS) {
    const lits = all.filter((l) => tier.admits(l, sources.get(l.file) ?? ''));
    const inst = instrument(new Map(sources), lits);
    step(`Putting ${lits.length} values on the live channel (${tier.name})`);
    let url: string;
    try {
      url = await host.start(inst.files);
    } catch (e) {
      step(
        `The ${tier.name} channel does not start: ${String((e as Error).message ?? e).slice(0, 200)}`,
      );
      continue;
    }
    const plain = await host.capture(url, pageScript(inst.meta, empty));
    const diff = differences(reference, plain, unstable);
    if (diff.length) {
      step(
        `The ${tier.name} channel changes ${diff.length} properties of the program; narrowing`,
      );
      continue;
    }
    const onChannel = new Set(lits.map((l) => l.id));
    step(`Mapping ${lits.length} values through the channel`);
    const map = await probe(
      sources,
      {
        baseline: () => host.capture(url, pageScript(inst.meta, empty)),
        run: (set) =>
          host.capture(
            url,
            pageScript(
              inst.meta,
              new Map(set.map((l) => [inst.channel.get(l.id)!, perturb(l)])),
            ),
          ),
      },
      {
        concurrency: host.concurrency,
        noiseRuns: opts.noiseRuns ?? 2,
        only: (l) => onChannel.has(l.id),
      },
    );
    return {
      map,
      tier: tier.name,
      inst,
      url,
      unmapped: all.length - lits.length,
      log,
    };
  }
  step('No channel tier keeps the program as it is; nothing mapped');
  return {
    map: {
      baseline: reference,
      literals: [],
      roles: new Map(),
      unstable,
      runs: 0,
      ms: 0,
    },
    tier: null,
    inst: instrument(new Map(), []),
    url: plainUrl,
    unmapped: all.length,
    log,
  };
}
