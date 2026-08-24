import { describe, it, expect } from 'vitest';
import { penpotFacade, type PenpotLike } from '../../../../src/frontends/facade/penpot/penpotFacade';
import { createRecorder } from '../../../../src/frontends/universal/recorder';
import { nodeId } from '../../../../src/ir/operation';
import { createEventsHub, type EventsHub } from '../../../../src/frontends/runtime/events';
import { Unimplemented } from '../../../../src/errors';
import { makeFakeEvents, tick } from '../../runtime/_fakeEvents';

/** Build a session-flavoured penpot façade over a fresh recorder + the given events hub. */
function penpotWithHub(hub: EventsHub): PenpotLike {
  const rec = createRecorder(new Map(), [], () => nodeId('t1'));
  return penpotFacade({ tx: rec.tx, hydrated: new Map(), selectionIds: [], events: hub });
}

describe('penpot.on / off', () => {
  it('penpot.on("selectionchange") delivers the selected id array (penpot-style)', async () => {
    const { events, sel } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    const penpot = penpotWithHub(hub);

    const seen: unknown[] = [];
    penpot.on('selectionchange', (ids) => seen.push(ids));

    sel.push({ kind: 'selectionChanged', selectedIds: ['a', 'b'], hoveredId: 'a' });
    await tick();

    expect(seen).toEqual([['a', 'b']]);
  });

  it('penpot.off(listenerId) removes the listener by its returned id', async () => {
    const { events, sel } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    const penpot = penpotWithHub(hub);

    let calls = 0;
    const id = penpot.on('selectionchange', () => {
      calls++;
    });
    sel.push({ kind: 'selectionChanged', selectedIds: ['a'], hoveredId: null });
    await tick();
    expect(calls).toBe(1);

    penpot.off(id);
    sel.push({ kind: 'selectionChanged', selectedIds: ['b'], hoveredId: null });
    await tick();
    expect(calls).toBe(1);
  });

  it('penpot.on returns a distinct symbol per subscription', () => {
    const { events } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    const penpot = penpotWithHub(hub);
    const a = penpot.on('selectionchange', () => {});
    const b = penpot.on('selectionchange', () => {});
    expect(typeof a).toBe('symbol');
    expect(a).not.toBe(b);
  });

  it('penpot.on("pagechange") delivers the neutral active-page id', async () => {
    const { events, page } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    const penpot = penpotWithHub(hub);

    const seen: unknown[] = [];
    penpot.on('pagechange', (p) => seen.push(p));

    page.push({ kind: 'pageChanged', activePageId: 'page-9' });
    await tick();

    expect(seen).toEqual(['page-9']);
  });

  it('penpot.on("themechange") throws Unimplemented (no theme stream on the surface)', () => {
    const { events } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    const penpot = penpotWithHub(hub);
    expect(() => penpot.on('themechange', () => {})).toThrow(Unimplemented);
  });

  it('penpot.on("filechange") throws Unimplemented (no neutral backing in R2)', () => {
    const { events } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    const penpot = penpotWithHub(hub);
    expect(() => penpot.on('filechange', () => {})).toThrow(Unimplemented);
  });

  it('on the one-shot path (no events hub) penpot.on access throws Unimplemented', () => {
    const rec = createRecorder(new Map(), [], () => nodeId('t1'));
    const penpot = penpotFacade({ tx: rec.tx, hydrated: new Map(), selectionIds: [] });
    expect(() => (penpot as unknown as { on: unknown }).on).toThrow(Unimplemented);
  });

  /**
   * The same defect the figma façade carried, in the same shape: `type` is a
   * word the HOSTED plugin chose, and the registry it keys was a plain object,
   * so `penpot.on('constructor', cb)` resolved the `Object` function, passed the
   * falsy guard, and reached the hub as an event kind instead of producing the
   * `Unimplemented` an absent row exists to produce.
   */
  for (const type of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'nope']) {
    it(`penpot.on(${JSON.stringify(type)}) throws Unimplemented, naming the event`, () => {
      const { events } = makeFakeEvents();
      const hub = createEventsHub(events, new AbortController().signal);
      const penpot = penpotWithHub(hub);
      const subscribe = (): void => {
        // `penpot.on` returns a listener symbol; a call that reaches the return
        // has already failed the test, so the value is deliberately discarded.
        (penpot as unknown as { on(t: string, cb: () => void): symbol }).on(type, () => {});
      };

      expect(subscribe).toThrow(Unimplemented);
      expect(subscribe).toThrow(`penpot.on:${type}`);
    });
  }
});
