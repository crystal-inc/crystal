import { describe, it, expect } from 'vitest';
import { figmaFacade, type FigmaLike } from '../../../../src/frontends/facade/figma/figmaFacade';
import { createRecorder } from '../../../../src/frontends/universal/recorder';
import { nodeId } from '../../../../src/ir/operation';
import { createEventsHub, type EventsHub, type NeutralDocumentChange } from '../../../../src/frontends/runtime/events';
import { Unimplemented } from '../../../../src/errors';
import { makeFakeEvents, tick } from '../../runtime/_fakeEvents';

/** Build a session-flavoured figma façade over a fresh recorder + the given events hub. */
function figmaWithHub(hub: EventsHub): FigmaLike {
  const rec = createRecorder(new Map(), [], () => nodeId('t1'));
  return figmaFacade({ tx: rec.tx, hydrated: new Map(), selectionIds: [], events: hub });
}

describe('figma.on / once / off', () => {
  it('figma.on("selectionchange") delivers (arg-free, figma-style)', async () => {
    const { events, sel } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    const figma = figmaWithHub(hub);

    const args: unknown[] = [];
    figma.on('selectionchange', (e) => args.push(e));

    sel.push({ kind: 'selectionChanged', selectedIds: ['a'], hoveredId: null });
    await tick();

    expect(args).toHaveLength(1);
    expect(args[0]).toBeUndefined(); // figma selectionchange fires arg-free
  });

  it('figma.off removes the listener', async () => {
    const { events, sel } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    const figma = figmaWithHub(hub);

    let calls = 0;
    const cb = (): void => {
      calls++;
    };
    figma.on('selectionchange', cb);
    sel.push({ kind: 'selectionChanged', selectedIds: ['a'], hoveredId: null });
    await tick();
    expect(calls).toBe(1);

    figma.off('selectionchange', cb);
    sel.push({ kind: 'selectionChanged', selectedIds: ['b'], hoveredId: null });
    await tick();
    expect(calls).toBe(1);
  });

  it('figma.once fires exactly once then auto-removes', async () => {
    const { events, sel } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    const figma = figmaWithHub(hub);

    let calls = 0;
    figma.once('selectionchange', () => {
      calls++;
    });

    sel.push({ kind: 'selectionChanged', selectedIds: ['a'], hoveredId: null });
    await tick();
    sel.push({ kind: 'selectionChanged', selectedIds: ['b'], hoveredId: null });
    await tick();

    expect(calls).toBe(1);
  });

  it('figma.on("currentpagechange") maps to the neutral page stream', async () => {
    const { events, page } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    const figma = figmaWithHub(hub);

    let fired = 0;
    figma.on('currentpagechange', () => {
      fired++;
    });

    page.push({ kind: 'pageChanged', activePageId: 'p2' });
    await tick();

    expect(fired).toBe(1);
  });

  it('figma.on("documentchange") receives the batched neutral delta', async () => {
    const { events, added, removed } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    const figma = figmaWithHub(hub);

    const batches: NeutralDocumentChange[] = [];
    figma.on('documentchange', (e) => batches.push(e as NeutralDocumentChange));

    added.push({ kind: 'nodeAdded', nodeId: 'n1' });
    removed.push({ kind: 'nodeRemoved', nodeId: 'n2' });
    await tick();

    expect(batches).toHaveLength(1);
    expect(batches[0]!.changes).toEqual([
      { type: 'create', id: 'n1' },
      { type: 'delete', id: 'n2' },
    ]);
  });

  it('figma.on("timerstart") throws Unimplemented (no surface backing)', () => {
    const { events } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    const figma = figmaWithHub(hub);
    expect(() => figma.on('timerstart', () => {})).toThrow(Unimplemented);
  });

  it('figma.on("run") throws Unimplemented (lifecycle deferred to the session runner, R3)', () => {
    const { events } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    const figma = figmaWithHub(hub);
    expect(() => figma.on('run', () => {})).toThrow(Unimplemented);
  });

  it('on the one-shot path (no events hub) figma.on access throws Unimplemented', () => {
    const rec = createRecorder(new Map(), [], () => nodeId('t1'));
    const figma = figmaFacade({ tx: rec.tx, hydrated: new Map(), selectionIds: [] });
    expect(() => (figma as unknown as { on: unknown }).on).toThrow(Unimplemented);
  });

  /**
   * An event type the union does not contain, from a plugin this SDK did not
   * compile. `FigmaEventType` is a claim about a hosted plugin's source — which
   * may be JavaScript, or TypeScript with a cast — so the type alone never
   * constrained the word arriving here.
   *
   * `figma.on('constructor', cb)` used to resolve the `Object` function off the
   * plain-object registry's prototype, walk straight through the `if (!neutral)`
   * guard that exists to raise the `Unimplemented` below, and hand a FUNCTION to
   * the hub as an event kind. The hub then indexes its own per-kind listener
   * record with it and dies on `undefined.add`, so the author gets a `TypeError`
   * about our internals instead of a refusal naming the event they asked for.
   */
  for (const type of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'nope']) {
    it(`figma.on(${JSON.stringify(type)}) throws Unimplemented, naming the event`, () => {
      const { events } = makeFakeEvents();
      const hub = createEventsHub(events, new AbortController().signal);
      const figma = figmaWithHub(hub);
      const subscribe = (): void =>
        (figma as unknown as { on(t: string, cb: () => void): void }).on(type, () => {});

      expect(subscribe).toThrow(Unimplemented);
      expect(subscribe).toThrow(`figma.on:${type}`);
    });
  }
});
