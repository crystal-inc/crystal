import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { openEditorDoc } from '@test/_editorDoc';
import { startPrototypeFlow } from '@/features/editor/core/operations/prototype/startPrototypeFlow';
import { setPrototypeFlowStart } from '@/features/editor/core/operations/prototype/setPrototypeFlowStart';

let doc: WorkspaceDoc;
let graph: SceneGraph;
let cleanup: () => void;

beforeEach(async () => {
  ({ doc, graph, cleanup } = await openEditorDoc('start-prototype-flow'));
  for (const id of ['home', 'detail', 'cart'])
    graph.addNode({ ...createTestNode('frame'), id, name: id });
  graph.addNode({ ...createTestNode('rect'), id: 'button' }, 'home');
  doc.undo.stopCapturing();
});

afterEach(() => cleanup());

const flowStartOf = (id: string) =>
  graph.getNode(id)!.components.prototype?.flowStart;

describe('startPrototypeFlow', () => {
  it('names a new flow after the smallest free Flow N, as one undo step', async () => {
    await setPrototypeFlowStart({ nodeId: 'detail', name: 'Flow 1' });
    doc.undo.stopCapturing();
    const result = await startPrototypeFlow({ nodeId: 'home' });
    expect(result).toMatchObject({ ok: true, data: { name: 'Flow 2' } });
    expect(flowStartOf('home')).toEqual({ name: 'Flow 2' });
    expect(doc.undo.peekUndoLabel()).toBe('Set flow start');
    doc.undo.undo();
    expect(flowStartOf('home')).toBeUndefined();
  });

  it('keeps the name of a flow the screen already starts', async () => {
    await setPrototypeFlowStart({ nodeId: 'home', name: 'Onboarding' });
    const result = await startPrototypeFlow({ nodeId: 'home' });
    expect(result).toMatchObject({ ok: true, data: { name: 'Onboarding' } });
    expect(flowStartOf('home')).toEqual({ name: 'Onboarding' });
  });

  it('refuses a layer that is not a screen', async () => {
    const result = await startPrototypeFlow({ nodeId: 'button' });
    expect(result.ok).toBe(false);
    expect(graph.getNode('button')!.components.prototype).toBeUndefined();
  });
});
