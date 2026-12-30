import { describe, expect, it } from 'vitest';
import { probe } from '../src/probe';
import { derive } from '../src/derive';
import { emitCrystal } from '../src/emit';
import { buildContract } from '../src/contract';
import { designState } from '../src/design';
import { instrument, jsChannelSafe, channelSafe } from '../src/channel';
import { scanLiterals } from '../src/literals';
import {
  liveHash,
  liveOverrides,
  livePrelude,
  withLivePrelude,
} from '../src/live';
import { rebuild, SOURCES } from './_program';
import { withToken } from './_designEdits';
import { linkedPlan } from './_linked';

/** Runs the prelude against a tiny page: an address, a head, listeners. */
function page(hash: string, hostTable?: Record<string, unknown>) {
  const listeners: Array<() => void> = [];
  const style = { textContent: '', isConnected: false };
  const env = {
    location: {
      hash,
      reloads: 0,
      reload() {
        this.reloads++;
      },
    },
    document: {
      head: {
        appendChild: () => {
          style.isConnected = true;
        },
      },
      documentElement: {},
      createElement: () => style,
    },
    addEventListener: (_: string, l: () => void) => listeners.push(l),
    // a host's page script (the probe's) runs before the document's prelude
    globalThis: (hostTable ? { __crystalLit: hostTable } : {}) as {
      __crystalLit?: unknown;
    },
  };
  new Function(
    'location',
    'document',
    'addEventListener',
    'globalThis',
    livePrelude(),
  )(env.location, env.document, env.addEventListener, env.globalThis);
  return {
    ...env,
    style,
    navigate(next: string) {
      env.location.hash = next;
      listeners.forEach((l) => l());
    },
  };
}

describe('live', () => {
  it('reads the override table from the address before the app runs, and does nothing without one', () => {
    expect(page('').globalThis.__crystalLit).toBeUndefined();
    // the probe's overrides survive a document without a live address
    expect(page('', { L1: 17 }).globalThis.__crystalLit).toEqual({ L1: 17 });
    const p = page(
      `#crystal-live=${encodeURIComponent(JSON.stringify({ js: { L1: 18 }, css: { L2: '20px' } }))}`,
    );
    expect(p.globalThis.__crystalLit).toEqual({ L1: 18 });
    expect(p.style.textContent).toBe(':root { --crystal-L2: 20px; }');
  });

  it('applies a style change in place and reloads only for a change in code', () => {
    const p = page(
      `#crystal-live=${encodeURIComponent(JSON.stringify({ js: {}, css: { L2: '20px' } }))}`,
    );
    p.navigate(
      `#crystal-live=${encodeURIComponent(JSON.stringify({ js: {}, css: { L2: '24px' } }))}`,
    );
    expect(p.style.textContent).toBe(':root { --crystal-L2: 24px; }');
    expect(p.location.reloads).toBe(0);
    p.navigate(
      `#crystal-live=${encodeURIComponent(JSON.stringify({ js: { L1: 19 }, css: {} }))}`,
    );
    expect(p.location.reloads).toBe(1);
  });

  it('puts the prelude first in the document head', () => {
    expect(
      withLivePrelude('<html><head><title>x</title></head></html>'),
    ).toMatch(/^<html><head><script data-crystal-live>/);
  });

  it('turns the design as it is now into the overrides that make the app show it', async () => {
    const map = await probe(SOURCES, rebuild());
    const der = derive(map, SOURCES);
    const contract = buildContract(
      der,
      map.baseline.boundary,
      map.baseline.viewport,
    );
    const lits = [...SOURCES].flatMap(([f, t]) =>
      scanLiterals(f, t).filter(
        (l) => channelSafe(l, t) || jsChannelSafe(l, t),
      ),
    );
    const inst = instrument(new Map(SOURCES), lits);
    const crystal = emitCrystal(der, {
      title: 'Live',
      viewport: map.baseline.viewport,
    });
    // nothing moved: nothing to override
    expect(
      liveOverrides(contract, designState(crystal, contract), inst).size,
    ).toBe(0);
    const edited = withToken(crystal, 'color.accent', '#e8590c');
    const overrides = liveOverrides(
      contract,
      designState(edited, contract),
      inst,
    );
    const accent = lits.find((l) => l.raw === '#5b3df5')!;
    expect(overrides).toEqual(
      new Map([[inst.channel.get(accent.id)!, '#e8590c']]),
    );
    expect(decodeURIComponent(liveHash(inst.meta, overrides))).toContain(
      '"#e8590c"',
    );
  });

  it('gives the zero of a style sheet a unit with its new size', () => {
    const sources = new Map([['a.css', '.a { border-radius: 0; }']]);
    const { contract } = linkedPlan({
      sources,
      bindings: [
        { node: 'a', attr: 'radius', file: 'a.css', literal: () => true },
      ],
      shows: { a: { radius: 0 } },
      design: {},
    });
    const overrides = liveOverrides(
      contract,
      { values: new Map([['a', { radius: 16 }]]), tokens: new Map() },
      instrument(sources, scanLiterals('a.css', sources.get('a.css')!)),
    );
    expect([...overrides.values()]).toEqual(['16px']);
  });
});
