import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { openEditorDoc } from '@test/_editorDoc';
import { TIME_FILL_PROGRAM } from '@/features/editor/bench/buildProgramBenchScene';
import {
  ATTACH_TEST_PROGRAM_LABEL,
  attachTestProgram,
} from '@/features/editor/devtools/tabs/performance/attachTestProgram';

let doc: WorkspaceDoc;
let graph: SceneGraph;
let cleanup: () => void;

beforeEach(async () => {
  ({ doc, graph, cleanup } = await openEditorDoc('attach-test-program'));
  graph.addNode({ ...createTestNode('rect'), id: 'a' });
  graph.addNode({ ...createTestNode('ellipse'), id: 'b' });
  graph.addNode({ ...createTestNode('text'), id: 't' });
  doc.undo.stopCapturing();
});

afterEach(() => cleanup());

const programFillsOf = (id: string) =>
  (graph.getNode(id)!.components.fills?.fills ?? []).filter(
    (fill) => fill.paint.type === 'program',
  );

describe('attachTestProgram', () => {
  it('upserts the time-reading definition and gives each layer a program fill, as one undo step', async () => {
    const fillsBefore = graph.getNode('a')!.components.fills;
    const result = await attachTestProgram({
      doc,
      graph,
      nodeIds: ['a', 'b'],
    });

    expect(result).toEqual({ ok: true, attached: 2 });
    expect(doc.programs.get(TIME_FILL_PROGRAM.id)).toEqual(TIME_FILL_PROGRAM);
    for (const id of ['a', 'b']) {
      expect(programFillsOf(id)).toMatchObject([
        { paint: { type: 'program', programId: TIME_FILL_PROGRAM.id } },
      ]);
    }
    expect(doc.undo.peekUndoLabel()).toBe(ATTACH_TEST_PROGRAM_LABEL);

    await doc.undo.undo();
    expect(doc.programs.get(TIME_FILL_PROGRAM.id)).toBeUndefined();
    expect(graph.getNode('a')!.components.fills).toEqual(fillsBefore);
    expect(programFillsOf('b')).toEqual([]);
  });

  it('skips text layers: their paint lives in marks, not node-level fills', async () => {
    const textFillsBefore = graph.getNode('t')!.components.fills;
    const before = doc.undo.undoStackLength;
    const result = await attachTestProgram({
      doc,
      graph,
      nodeIds: ['a', 't'],
    });

    expect(result).toEqual({ ok: true, attached: 1 });
    expect(programFillsOf('a')).toHaveLength(1);
    expect(graph.getNode('t')!.components.fills).toEqual(textFillsBefore);
    expect(doc.undo.undoStackLength).toBe(before + 1);
  });

  it('refuses a selection of only text layers and writes nothing', async () => {
    const before = doc.undo.undoStackLength;
    const result = await attachTestProgram({ doc, graph, nodeIds: ['t'] });
    expect(result.ok).toBe(false);
    expect(doc.programs.get(TIME_FILL_PROGRAM.id)).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(before);
  });

  it('refuses an empty selection and writes nothing', async () => {
    const before = doc.undo.undoStackLength;
    const result = await attachTestProgram({ doc, graph, nodeIds: [] });
    expect(result.ok).toBe(false);
    expect(doc.programs.get(TIME_FILL_PROGRAM.id)).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(before);
  });
});
