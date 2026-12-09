import { describe, it, expect } from 'vitest';
import { WorkspaceTesting } from '../src/testing';
import { atomicWithStackItemMeta } from '../src/atomic/atomicWithStackItemMeta';

describe('atomicWithStackItemMeta', () => {
  it('patchMeta receives the just-added stack item meta and can stamp arbitrary keys', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'aw-meta-1' });
    const page = doc.getPages()[0]!;

    await atomicWithStackItemMeta(
      doc,
      'tagged',
      (meta) => {
        meta.set('custom-key', 'hello');
        meta.set('count', 42);
      },
      () => {
        page.sceneGraph.addNode({
          id: 'n1',
          type: 'rect',
          name: 'r',
          parentId: null,
          components: {
            transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
            appearance: {
              opacity: 1,
              visible: true,
              locked: false,
              blendMode: 'normal',
            },
          },
        });
      },
    );

    // Inspect the history entry to verify the stack item carries
    // our stamped keys alongside the auto-stamped label.
    const stack = doc.undo.undoEntries();
    expect(stack.length).toBe(1);
    const top = stack[stack.length - 1]!;
    expect(top.meta.get('custom-key')).toBe('hello');
    expect(top.meta.get('count')).toBe(42);
    expect(top.meta.get('label')).toBe('tagged');
    await doc.destroy();
  });

  it("stamps the action's entry, not another writer's opened first inside it", async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'aw-meta-typing' });
    const page = doc.getPages()[0]!;
    const typing = { key: 'y-sync$' };
    doc.undo.addTrackedOrigin(typing);
    const rect = (id: string) => ({
      id,
      type: 'rect' as const,
      name: id,
      parentId: null,
      components: {
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
        appearance: {
          opacity: 1,
          visible: true,
          locked: false,
          blendMode: 'normal' as const,
        },
      },
    });

    await atomicWithStackItemMeta(
      doc,
      'tagged',
      (meta) => meta.set('custom-key', 'hello'),
      async () => {
        doc.ydoc.transact(() => page.sceneGraph.addNode(rect('t')), typing);
        await Promise.resolve();
        page.sceneGraph.addNode(rect('a'));
      },
    );

    const stack = doc.undo.undoEntries();
    expect(stack.map((item) => item.meta.get('custom-key'))).toEqual([
      undefined,
      'hello',
    ]);
    expect(stack[1]!.meta.get('label')).toBe('tagged');
    await doc.destroy();
  });

  it('patchMeta is NOT invoked when the atomic body produces no tracked writes', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'aw-meta-2' });
    let patchInvocations = 0;

    await atomicWithStackItemMeta(
      doc,
      'no-op',
      () => {
        patchInvocations++;
      },
      () => {
        // body intentionally writes nothing
      },
    );

    expect(patchInvocations).toBe(0);
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });

  it('queued behind another atomic — meta lands on OUR stack item, not the predecessor', async () => {
    // Regression guard: a previous design subscribed to `stack-item-added`
    // BEFORE awaiting `doc.atomic`. Because top-level atomics are serialised
    // via ActionQueue, a sibling atomic running ahead in the queue would
    // fire stack-item-added FIRST — the early listener would patch the
    // wrong stack item and self-unsubscribe before our own writes fired.
    // Subscribing INSIDE the atomic body fixes the race.
    const doc = await WorkspaceTesting.open({ workspaceId: 'aw-meta-4' });
    const page = doc.getPages()[0]!;

    // Kick off the predecessor atomic first (don't await yet — let it sit
    // in-flight on the ActionQueue so our helper enqueues behind it).
    const predecessor = doc.atomic('predecessor', () => {
      page.sceneGraph.addNode({
        id: 'pred',
        type: 'rect',
        name: 'p',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
        },
      });
    });

    // Enqueue our helper behind the predecessor. With the early-subscribe
    // bug, our listener would fire on the predecessor's stack-item-added
    // and stamp `tagged-mark` onto the WRONG stack item.
    const tagged = atomicWithStackItemMeta(
      doc,
      'tagged',
      (meta) => {
        meta.set('tagged-mark', true);
      },
      () => {
        page.sceneGraph.addNode({
          id: 'tag',
          type: 'rect',
          name: 't',
          parentId: null,
          components: {
            transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
            appearance: {
              opacity: 1,
              visible: true,
              locked: false,
              blendMode: 'normal',
            },
          },
        });
      },
    );

    await Promise.all([predecessor, tagged]);

    const stack = doc.undo.undoEntries();
    expect(stack.length).toBe(2);
    const [predItem, taggedItem] = stack;
    expect(predItem!.meta.get('label')).toBe('predecessor');
    expect(predItem!.meta.has('tagged-mark')).toBe(false);
    expect(taggedItem!.meta.get('label')).toBe('tagged');
    expect(taggedItem!.meta.get('tagged-mark')).toBe(true);
    await doc.destroy();
  });

  it('one-shot: a subsequent atomic does NOT inherit a previous patchMeta from this helper', async () => {
    // Regression guard for "listener leak when atomic produces no writes
    // — finally { off() } cleanup".
    const doc = await WorkspaceTesting.open({ workspaceId: 'aw-meta-3' });
    const page = doc.getPages()[0]!;

    // First call: empty body, so the listener was registered but never fired
    // — `finally` must unsubscribe it.
    await atomicWithStackItemMeta(
      doc,
      'first',
      (meta) => {
        meta.set('first-mark', true);
      },
      () => {
        // no writes
      },
    );

    // Second call: plain doc.atomic — must NOT carry meta from the
    // previous helper invocation.
    await doc.atomic('second', () => {
      page.sceneGraph.addNode({
        id: 'n1',
        type: 'rect',
        name: 'r',
        parentId: null,
        components: {
          transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
          appearance: {
            opacity: 1,
            visible: true,
            locked: false,
            blendMode: 'normal',
          },
        },
      });
    });

    const stack = doc.undo.undoEntries();
    expect(stack.length).toBe(1);
    expect(stack[stack.length - 1]!.meta.has('first-mark')).toBe(false);
    expect(stack[stack.length - 1]!.meta.get('label')).toBe('second');
    await doc.destroy();
  });
});
