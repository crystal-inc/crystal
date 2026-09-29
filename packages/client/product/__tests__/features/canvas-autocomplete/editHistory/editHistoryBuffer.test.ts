import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { baseNodeFromCrystalNode, parse } from '@repo/crystal-format';
import { createNode, createStandaloneTextFragment } from '@repo/engine/nodes';
import { uniformValue } from '@repo/shared';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { acquireProjection } from '@/features/canvas-autocomplete/projection/docProjection';
import {
  createEditHistoryBuffer,
  RECENT_EDIT_WINDOW_MS,
} from '@/features/canvas-autocomplete/editHistory/editHistoryBuffer';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

async function setup() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `hist-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  for (const [i, id] of ['a', 'b'].entries())
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: i * 120, y: 0, width: 100, height: 80, rotation: 0 },
        cornerRadius: { cornerRadius: uniformValue(0) },
      }),
      id,
    });
  const handle = acquireProjection(doc);
  let now = 1_000;
  const buffer = createEditHistoryBuffer({
    doc,
    projection: handle.projection,
    now: () => now,
  });
  cleanups.push(() => {
    buffer.dispose();
    handle.release();
  });
  return {
    doc,
    page,
    buffer,
    tick: (ms: number) => {
      now += ms;
    },
  };
}

describe('editHistoryBuffer', () => {
  it('records text editing in the canonical file and protects authored content', async () => {
    const { doc, page, buffer } = await setup();
    const before = parse(
      '<Crystal version="1"><Page id="p1" name="Audit"><Text id="label" x={0} y={0} w={100} h={30}>Krok 1</Text></Page></Crystal>',
      { mode: 'strict' },
    );
    const after = parse(
      '<Crystal version="1"><Page id="p1" name="Audit"><Text id="label" x={0} y={0} w={100} h={30}>Krok 2</Text></Page></Crystal>',
      { mode: 'strict' },
    );
    if (!before.ok || !after.ok) throw new Error('Bad text fixture');
    page.sceneGraph.addNode(
      baseNodeFromCrystalNode(before.doc.nodes.get('label')!).node,
      null,
    );
    await runWorkspaceAction(doc, 'Edit text', (m) => {
      m.scene(page.id).updateComponent('label', 'text', {
        doc: createStandaloneTextFragment(after.doc.nodes.get('label')!.text!),
      });
    });
    expect(buffer.authoredKeys(page.id).has('label:text')).toBe(true);
    expect(buffer.recent()[0]).toMatchObject({
      nodeIds: ['label'],
      attrs: ['text'],
    });
    expect(buffer.recent()[0]?.unidiff).toContain('Krok 2');
  });

  it('records a committed attribute change as a unidiff and marks the attribute authored', async () => {
    const { doc, page, buffer } = await setup();
    await runWorkspaceAction(doc, 'Set radius', (m) => {
      m.scene(page.id).updateComponent('a', 'cornerRadius', {
        cornerRadius: uniformValue(12),
      });
    });
    const recent = buffer.recent();
    expect(recent).toHaveLength(1);
    expect(recent[0]!.nodeIds).toEqual(['a']);
    expect(recent[0]!.attrs).toEqual(['radius']);
    expect(recent[0]!.unidiff).toContain('@@ -3,1 +3,1 @@');
    expect(recent[0]!.unidiff).toContain('+    <Rect id="a"');
    expect(recent[0]!.unidiff).toContain('radius={12}');
    expect(buffer.authoredKeys(page.id).has('a:radius')).toBe(true);
  });

  it('forgets records older than the window but keeps authored keys; ignores the autocomplete label', async () => {
    const { doc, page, buffer, tick } = await setup();
    await runWorkspaceAction(doc, 'Set radius', (m) => {
      m.scene(page.id).updateComponent('a', 'cornerRadius', {
        cornerRadius: uniformValue(12),
      });
    });
    tick(RECENT_EDIT_WINDOW_MS + 1);
    expect(buffer.recent()).toHaveLength(0);
    expect(buffer.authoredKeys(page.id).has('a:radius')).toBe(true);
    await runWorkspaceAction(doc, 'Autocomplete', (m) => {
      m.scene(page.id).updateComponent('b', 'cornerRadius', {
        cornerRadius: uniformValue(12),
      });
    });
    expect(buffer.recent()).toHaveLength(0);
    expect(buffer.authoredKeys(page.id).has('b:radius')).toBe(false);
  });

  it('keeps at most eight records, newest last', async () => {
    const { doc, page, buffer, tick } = await setup();
    for (let i = 1; i <= 10; i += 1) {
      await runWorkspaceAction(doc, 'Move', (m) => {
        m.scene(page.id).updateComponent('a', 'transform', { x: i });
      });
      tick(10);
    }
    const recent = buffer.recent();
    expect(recent).toHaveLength(8);
    expect(recent[7]!.unidiff).toContain('x={10}');
  });
});
