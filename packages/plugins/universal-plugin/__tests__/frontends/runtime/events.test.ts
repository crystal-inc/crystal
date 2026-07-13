import { describe, it, expect } from 'vitest';
import { createEventsHub, type NeutralDocumentChange } from '../../../src/frontends/runtime/events';
import { makeFakeEvents, tick } from './_fakeEvents';

describe('createEventsHub', () => {
  it('fans a selectionChanged surface event out to a subscribed callback (neutral payload)', async () => {
    const { events, sel } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);

    const seen: Array<{ selectedIds: readonly string[]; hoveredId: string | null }> = [];
    hub.on('selectionchange', (p) => seen.push({ selectedIds: p.selectedIds, hoveredId: p.hoveredId }));

    sel.push({ kind: 'selectionChanged', selectedIds: ['a', 'b'], hoveredId: 'a' });
    await tick();

    expect(seen).toEqual([{ selectedIds: ['a', 'b'], hoveredId: 'a' }]);
  });

  it('off stops further delivery to that callback', async () => {
    const { events, sel } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);

    let calls = 0;
    const cb = (): void => {
      calls++;
    };
    hub.on('selectionchange', cb);

    sel.push({ kind: 'selectionChanged', selectedIds: ['a'], hoveredId: null });
    await tick();
    expect(calls).toBe(1);

    hub.off('selectionchange', cb);
    sel.push({ kind: 'selectionChanged', selectedIds: ['b'], hoveredId: null });
    await tick();
    expect(calls).toBe(1);
  });

  it('is LAZY — a stream is not subscribed until the first callback for its kind registers', () => {
    const { events, sel, page, added } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);

    // No subscription yet → zero streams touched.
    expect(sel.started).toBe(0);
    expect(page.started).toBe(0);
    expect(added.started).toBe(0);

    hub.on('selectionchange', () => {});
    expect(sel.started).toBe(1);
    // other kinds still untouched
    expect(page.started).toBe(0);
    expect(added.started).toBe(0);
  });

  it('starts each loop at most once no matter how many callbacks subscribe', () => {
    const { events, sel } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    hub.on('selectionchange', () => {});
    hub.on('selectionchange', () => {});
    hub.on('selectionchange', () => {});
    expect(sel.started).toBe(1);
  });

  it('dispose() cancels every started loop (leak-free)', () => {
    const { events, sel, added, changed, removed } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    hub.on('selectionchange', () => {});
    hub.on('documentchange', () => {});
    expect(sel.started).toBe(1);
    expect(added.started).toBe(1);
    expect(changed.started).toBe(1);
    expect(removed.started).toBe(1);

    hub.dispose();

    // every started iterator was torn down
    expect(sel.ended).toBe(sel.started);
    expect(added.ended).toBe(added.started);
    expect(changed.ended).toBe(changed.started);
    expect(removed.ended).toBe(removed.started);
  });

  it('dispose() drops a pending documentchange batch before its queued microtask can notify listeners', async () => {
    const { events, added } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    const batches: NeutralDocumentChange[] = [];
    hub.on('documentchange', (payload) => batches.push(payload));

    added.push({ kind: 'nodeAdded', nodeId: 'late' });
    await Promise.resolve(); // pump enqueues the documentchange flush microtask
    hub.dispose();
    await tick();

    expect(batches).toHaveLength(0);
  });

  it('aborting the external session signal tears the loops down too', () => {
    const { events, sel } = makeFakeEvents();
    const ac = new AbortController();
    const hub = createEventsHub(events, ac.signal);
    hub.on('selectionchange', () => {});
    expect(sel.started).toBe(1);
    expect(sel.ended).toBe(0);

    ac.abort();
    expect(sel.ended).toBe(1);
  });

  it('a subscription made after dispose never starts a loop', () => {
    const { events, sel } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);
    hub.dispose();
    hub.on('selectionchange', () => {});
    expect(sel.started).toBe(0);
  });

  it('documentchange MERGES the three node streams and batches adds+removes into one delta', async () => {
    const { events, added, removed } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);

    const batches: NeutralDocumentChange[] = [];
    hub.on('documentchange', (p) => batches.push(p));

    // Both pushed synchronously → the two node-stream loop bodies + the flush run
    // in the same microtask checkpoint → ONE batched documentchange.
    added.push({ kind: 'nodeAdded', nodeId: 'n1' });
    removed.push({ kind: 'nodeRemoved', nodeId: 'n2' });
    await tick();

    expect(batches).toHaveLength(1);
    expect(batches[0]!.changes).toEqual([
      { type: 'create', id: 'n1' },
      { type: 'delete', id: 'n2' },
    ]);
  });

  it('documentchange update carries the changed property keys', async () => {
    const { events, changed } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);

    const batches: NeutralDocumentChange[] = [];
    hub.on('documentchange', (p) => batches.push(p));

    changed.push({ kind: 'nodeChanged', nodeId: 'n3', changedKeys: ['transform', 'fills'] });
    await tick();

    expect(batches).toHaveLength(1);
    expect(batches[0]!.changes).toEqual([{ type: 'update', id: 'n3', properties: ['transform', 'fills'] }]);
  });

  it('pagechange maps the active page id through', async () => {
    const { events, page } = makeFakeEvents();
    const hub = createEventsHub(events, new AbortController().signal);

    const seen: string[] = [];
    hub.on('pagechange', (p) => seen.push(p.activePageId));

    page.push({ kind: 'pageChanged', activePageId: 'page-2' });
    await tick();

    expect(seen).toEqual(['page-2']);
  });
});
