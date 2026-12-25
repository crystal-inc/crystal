import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { openEditorDoc } from '@test/_editorDoc';
import { addPrototypeInteraction } from '@/features/editor/core/operations/prototype/addPrototypeInteraction';
import { updatePrototypeInteraction } from '@/features/editor/core/operations/prototype/updatePrototypeInteraction';
import { removePrototypeInteraction } from '@/features/editor/core/operations/prototype/removePrototypeInteraction';
import {
  clearPrototypeFlowStart,
  setPrototypeFlowStart,
} from '@/features/editor/core/operations/prototype/setPrototypeFlowStart';
import { connectPrototype } from '@/features/editor/core/operations/prototype/connectPrototype';

let doc: WorkspaceDoc;
let graph: SceneGraph;
let cleanup: () => void;

beforeEach(async () => {
  ({ doc, graph, cleanup } = await openEditorDoc('prototype-ops'));
  graph.addNode({ ...createTestNode('frame'), id: 'home', name: 'Home' });
  graph.addNode({ ...createTestNode('frame'), id: 'detail', name: 'Detail' });
  graph.addNode(
    { ...createTestNode('rect'), id: 'button', name: 'Button' },
    'home',
  );
  graph.addNode(
    { ...createTestNode('frame'), id: 'card', name: 'Card' },
    'home',
  );
  graph.addNode({ ...createTestNode('slice'), id: 'slice' });
  doc.undo.stopCapturing();
});

afterEach(() => cleanup());

const prototypeOf = (id: string) => graph.getNode(id)!.components.prototype;

describe('prototype operations', () => {
  it('adds a click → navigate interaction as one labelled undo step', async () => {
    const result = await addPrototypeInteraction({
      nodeId: 'button',
      frameId: 'detail',
    });
    expect(result.ok).toBe(true);
    expect(prototypeOf('button')!.interactions).toMatchObject([
      {
        id: result.data!.interactionId,
        trigger: { kind: 'click' },
        action: {
          kind: 'navigate',
          frameId: 'detail',
          transition: { kind: 'instant' },
        },
      },
    ]);
    expect(doc.undo.peekUndoLabel()).toBe('Add interaction');
    doc.undo.undo();
    expect(prototypeOf('button')).toBeUndefined();
  });

  it('adds a back interaction when there is no frame to go to', async () => {
    await addPrototypeInteraction({ nodeId: 'button', frameId: null });
    expect(prototypeOf('button')!.interactions[0]!.action).toEqual({
      kind: 'back',
    });
  });

  it('updates and removes by id; an empty component is stored as absent', async () => {
    const added = await addPrototypeInteraction({
      nodeId: 'button',
      frameId: 'detail',
    });
    const interactionId = added.data!.interactionId;
    expect(
      await updatePrototypeInteraction({
        nodeId: 'button',
        interactionId,
        patch: {
          trigger: { kind: 'after-delay', delayMs: 1200 },
          action: {
            kind: 'open-overlay',
            frameId: 'detail',
            position: 'bottom',
            closeOnOutsideClick: false,
            transition: {
              kind: 'slide-in',
              durationMs: 99_999,
              easing: 'linear',
            },
          },
        },
      }),
    ).toMatchObject({ ok: true });
    expect(prototypeOf('button')!.interactions[0]).toMatchObject({
      trigger: { kind: 'after-delay', delayMs: 1200 },
      action: {
        kind: 'open-overlay',
        position: 'bottom',
        closeOnOutsideClick: false,
        // Clamped to the contract and given the direction slide-in needs.
        transition: {
          kind: 'slide-in',
          durationMs: 10_000,
          direction: 'right',
        },
      },
    });
    expect(doc.undo.peekUndoLabel()).toBe('Edit interaction');

    expect(
      await removePrototypeInteraction({ nodeId: 'button', interactionId }),
    ).toMatchObject({ ok: true });
    expect(prototypeOf('button')).toBeUndefined();
    expect(doc.undo.peekUndoLabel()).toBe('Remove interaction');
  });

  it('reports an unknown interaction or layer without writing', async () => {
    const before = doc.undo.undoStackLength;
    expect(
      await updatePrototypeInteraction({
        nodeId: 'button',
        interactionId: 'missing',
        patch: { trigger: { kind: 'click' } },
      }),
    ).toMatchObject({ ok: false, error: { code: 'missing-interaction' } });
    expect(
      await removePrototypeInteraction({
        nodeId: 'button',
        interactionId: 'missing',
      }),
    ).toMatchObject({ ok: false, error: { code: 'missing-interaction' } });
    expect(
      await addPrototypeInteraction({ nodeId: 'nope', frameId: null }),
    ).toMatchObject({ ok: false, error: { code: 'missing-node' } });
    expect(doc.undo.undoStackLength).toBe(before);
  });

  it('sets, renames and clears a flow start on a top-level frame only', async () => {
    expect(
      await setPrototypeFlowStart({ nodeId: 'home', name: '  Onboarding  ' }),
    ).toMatchObject({ ok: true });
    expect(prototypeOf('home')).toEqual({
      interactions: [],
      flowStart: { name: 'Onboarding' },
    });
    expect(doc.undo.peekUndoLabel()).toBe('Set flow start');

    await setPrototypeFlowStart({ nodeId: 'home', name: 'Checkout' });
    expect(prototypeOf('home')!.flowStart).toEqual({ name: 'Checkout' });

    expect(
      await setPrototypeFlowStart({ nodeId: 'home', name: '   ' }),
    ).toMatchObject({
      ok: false,
      error: { code: 'invalid-name' },
    });
    expect(
      await setPrototypeFlowStart({ nodeId: 'card', name: 'Nested' }),
    ).toMatchObject({
      ok: false,
      error: { code: 'not-a-screen' },
    });
    expect(prototypeOf('card')).toBeUndefined();

    await clearPrototypeFlowStart({ nodeId: 'home' });
    expect(prototypeOf('home')).toBeUndefined();
    expect(doc.undo.peekUndoLabel()).toBe('Remove flow start');
    doc.undo.undo();
    expect(prototypeOf('home')!.flowStart).toEqual({ name: 'Checkout' });
  });

  it('keeps interactions when the flow start changes, and the reverse', async () => {
    await setPrototypeFlowStart({ nodeId: 'home', name: 'Main' });
    await addPrototypeInteraction({ nodeId: 'home', frameId: 'detail' });
    expect(prototypeOf('home')).toMatchObject({
      flowStart: { name: 'Main' },
      interactions: [{ action: { frameId: 'detail' } }],
    });
    await clearPrototypeFlowStart({ nodeId: 'home' });
    expect(prototypeOf('home')).toMatchObject({
      interactions: [{ action: { frameId: 'detail' } }],
    });
    expect(prototypeOf('home')!.flowStart).toBeUndefined();
  });

  it('connects a layer to a screen, refusing itself and non-screens', async () => {
    const result = await connectPrototype({
      sourceId: 'button',
      targetFrameId: 'detail',
    });
    expect(result.ok).toBe(true);
    expect(prototypeOf('button')!.interactions).toMatchObject([
      {
        trigger: { kind: 'click' },
        action: { kind: 'navigate', frameId: 'detail' },
      },
    ]);
    expect(doc.undo.peekUndoLabel()).toBe('Connect to frame');

    expect(
      await connectPrototype({ sourceId: 'home', targetFrameId: 'home' }),
    ).toMatchObject({
      ok: false,
      error: { code: 'missing-frame' },
    });
    expect(
      await connectPrototype({ sourceId: 'button', targetFrameId: 'card' }),
    ).toMatchObject({
      ok: false,
      error: { code: 'missing-frame' },
    });
  });

  it('refuses a layer the engine refuses (a slice) and writes nothing', async () => {
    expect(
      await addPrototypeInteraction({ nodeId: 'slice', frameId: 'detail' }),
    ).toMatchObject({
      ok: false,
      error: { code: 'not-editable' },
    });
    expect(graph.getNode('slice')!.components).not.toHaveProperty('prototype');
  });
});
