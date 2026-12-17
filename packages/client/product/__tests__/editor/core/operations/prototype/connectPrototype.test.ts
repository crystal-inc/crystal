import { listPrototypeFlows } from '@/features/editor/core/prototype/prototypeFlow';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { openEditorDoc } from '@test/_editorDoc';
import {
  connectionActionFor,
  connectPrototype,
} from '@/features/editor/core/operations/prototype/connectPrototype';
import { nextPrototypeFlowName } from '@/features/editor/core/operations/prototype/nextPrototypeFlowName';

let doc: WorkspaceDoc;
let graph: SceneGraph;
let cleanup: () => void;

const frame = (
  id: string,
  x: number,
  width: number,
  height: number,
  extra = {},
) =>
  graph.addNode({
    ...createTestNode('frame', {
      transform: { x, y: 0, width, height, rotation: 0 },
    }),
    id,
    name: id,
    ...extra,
  });

beforeEach(async () => {
  ({ doc, graph, cleanup } = await openEditorDoc('prototype-connect'));
  frame('home', 0, 390, 844);
  frame('detail', 500, 390, 844);
  frame('sheet', 1000, 390, 400);
  frame('dialog', 1500, 300, 200);
  frame('wide', 2000, 600, 200);
  graph.addNode(
    {
      ...createTestNode('rect', {
        transform: { x: 20, y: 20, width: 100, height: 40, rotation: 0 },
      }),
      id: 'button',
      name: 'Button',
    },
    'home',
  );
  doc.undo.stopCapturing();
});

afterEach(() => cleanup());

const prototypeOf = (id: string) => graph.getNode(id)!.components.prototype;

describe('connectionActionFor', () => {
  it('navigates to a screen as large as the source screen', () => {
    expect(connectionActionFor(graph, 'button', 'detail')).toMatchObject({
      kind: 'navigate',
      frameId: 'detail',
    });
  });

  it('opens a screen-wide, shorter frame as a bottom sheet', () => {
    expect(connectionActionFor(graph, 'button', 'sheet')).toMatchObject({
      kind: 'open-overlay',
      frameId: 'sheet',
      position: 'bottom',
      closeOnOutsideClick: true,
    });
  });

  it('opens a narrower, shorter frame centred', () => {
    expect(connectionActionFor(graph, 'button', 'dialog')).toMatchObject({
      kind: 'open-overlay',
      position: 'center',
    });
  });

  it('navigates to a frame wider than the source screen, however short', () => {
    expect(connectionActionFor(graph, 'button', 'wide').kind).toBe('navigate');
  });

  it('navigates from a layer on no screen, and to the source screen itself', () => {
    graph.addNode({
      ...createTestNode('rect', {
        transform: { x: 0, y: 2000, width: 10, height: 10, rotation: 0 },
      }),
      id: 'loose',
    });
    expect(connectionActionFor(graph, 'loose', 'dialog').kind).toBe('navigate');
    expect(connectionActionFor(graph, 'button', 'home').kind).toBe('navigate');
  });

  it('forces a centred overlay on request', () => {
    expect(connectionActionFor(graph, 'button', 'detail', true)).toMatchObject({
      kind: 'open-overlay',
      position: 'center',
    });
  });
});

describe('nextPrototypeFlowName', () => {
  it('takes the smallest Flow N no flow of the page holds', () => {
    expect(
      nextPrototypeFlowName(listPrototypeFlows(graph).map(({ name }) => name)),
    ).toBe('Flow 1');
    graph.updateComponent('home', 'prototype', {
      interactions: [],
      flowStart: { name: 'Flow 1' },
    });
    graph.updateComponent('sheet', 'prototype', {
      interactions: [],
      flowStart: { name: 'Flow 3' },
    });
    expect(
      nextPrototypeFlowName(listPrototypeFlows(graph).map(({ name }) => name)),
    ).toBe('Flow 2');
  });
});

describe('connectPrototype', () => {
  it("starts Flow 1 on the source's screen with the page's first connection, in one undo step", async () => {
    const result = await connectPrototype({
      sourceId: 'button',
      targetFrameId: 'detail',
    });
    expect(result).toMatchObject({
      ok: true,
      data: { action: 'navigate', flowStartId: 'home' },
    });
    expect(prototypeOf('home')!.flowStart).toEqual({ name: 'Flow 1' });
    expect(prototypeOf('button')!.interactions).toHaveLength(1);
    expect(doc.undo.peekUndoLabel()).toBe('Connect to frame');
    doc.undo.undo();
    expect(prototypeOf('home')).toBeUndefined();
    expect(prototypeOf('button')).toBeUndefined();
  });

  it('starts no flow once the page has one', async () => {
    graph.updateComponent('detail', 'prototype', {
      interactions: [],
      flowStart: { name: 'Main' },
    });
    const result = await connectPrototype({
      sourceId: 'button',
      targetFrameId: 'sheet',
    });
    expect(result).toMatchObject({
      ok: true,
      data: { action: 'open-overlay', flowStartId: null },
    });
    expect(prototypeOf('home')).toBeUndefined();
  });

  it('writes the interaction and the flow start together when the source is the screen', async () => {
    await connectPrototype({ sourceId: 'home', targetFrameId: 'detail' });
    expect(prototypeOf('home')).toMatchObject({
      flowStart: { name: 'Flow 1' },
      interactions: [{ action: { kind: 'navigate', frameId: 'detail' } }],
    });
  });

  it('adds back / close overlay from a drop on empty canvas, starting no flow', async () => {
    expect(
      await connectPrototype({
        sourceId: 'button',
        localAction: 'close-overlay',
      }),
    ).toMatchObject({
      ok: true,
      data: { action: 'close-overlay', flowStartId: null },
    });
    expect(prototypeOf('button')!.interactions[0]!.action).toEqual({
      kind: 'close-overlay',
    });
    expect(prototypeOf('home')).toBeUndefined();
  });

  it('starts no flow on a screen the engine refuses, and still connects', async () => {
    graph.updateComponent('home', 'appearance', { locked: true });
    expect(
      await connectPrototype({ sourceId: 'button', targetFrameId: 'detail' }),
    ).toMatchObject({ ok: true, data: { flowStartId: null } });
    expect(prototypeOf('home')).toBeUndefined();
  });
});
