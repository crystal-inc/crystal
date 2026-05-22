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
            appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
          },
        });
      },
    );

    // Reach into the internal Y.UndoManager to verify the stack item carries
    // our stamped keys alongside the auto-stamped label.
    const stack = (doc.undo as unknown as { manager: { undoStack: Array<{ meta: Map<string, unknown> }> } }).manager.undoStack;
    expect(stack.length).toBe(1);
    const top = stack[stack.length - 1]!;
    expect(top.meta.get('custom-key')).toBe('hello');
    expect(top.meta.get('count')).toBe(42);
    expect(top.meta.get('label')).toBe('tagged');
    await doc.destroy();
  });

  it('patchMeta is NOT invoked when the atomic body produces no tracked writes', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'aw-meta-2' });
    let patchInvocations = 0;

    await atomicWithStackItemMeta(
      doc,
      'no-op',
      () => { patchInvocations++; },
      () => {
        // body intentionally writes nothing
      },
    );

    expect(patchInvocations).toBe(0);
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.destroy();
  });

  it('one-shot: a subsequent atomic does NOT inherit a previous patchMeta from this helper', async () => {
    // Regression guard for "listener leak when atomic produces no writes
    // — finally { off() } cleanup".
    const doc = await WorkspaceTesting.open({ workspaceId: 'aw-meta-3' });
    const page = doc.getPages()[0]!;

    // First call: empty body, so the listener was registered but never fired
    // — `finally` must unsubscribe it.
    await atomicWithStackItemMeta(doc, 'first', (meta) => {
      meta.set('first-mark', true);
    }, () => {
      // no writes
    });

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
          appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
        },
      });
    });

    const stack = (doc.undo as unknown as { manager: { undoStack: Array<{ meta: Map<string, unknown> }> } }).manager.undoStack;
    expect(stack.length).toBe(1);
    expect(stack[stack.length - 1]!.meta.has('first-mark')).toBe(false);
    expect(stack[stack.length - 1]!.meta.get('label')).toBe('second');
    await doc.destroy();
  });
});
