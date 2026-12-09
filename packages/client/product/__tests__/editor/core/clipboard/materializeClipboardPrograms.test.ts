import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { ProgramDefinition } from '@repo/paint';
import {
  createInstanceNode,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import { deepCloneSubtree } from '@repo/engine/scene';
import { NATIVE_SCENE_RESOURCE_LIMITS } from '@repo/engine/serialization';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { createWorkspaceClipboardTransfer } from '@/features/editor/core/clipboard/createWorkspaceClipboardTransfer';
import { materializeClipboardPrograms } from '@/features/editor/core/clipboard/materializeClipboardPrograms';

const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of documents.splice(0)) await doc.destroy();
});

async function workspace(workspaceId: string) {
  const doc = await WorkspaceDoc.createEphemeral({ workspaceId });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const state = createStateProvider({
    document: doc,
    state: mainCanvasViewState,
    signal: new AbortController().signal,
    isCurrent: () => true,
    getPage: () => page,
    getGraph: () => page.sceneGraph,
  });
  return {
    doc,
    page,
    state,
    clipboard: createWorkspaceClipboardTransfer(() => doc),
  };
}

const fillProgram = (
  id: string,
  source = 'half4 main(float2 p) { return half4(1); }',
): ProgramDefinition => ({
  id,
  name: 'Grain',
  role: 'fill',
  source,
  inputs: [],
});

const effectProgram = (id: string): ProgramDefinition => ({
  id,
  name: 'Glow',
  role: 'effect',
  source: 'half4 main(float2 p) { return half4(0.5); }',
  inputs: [],
  bleed: 4,
});

function programNode(fillId: string, effectId?: string): BaseNode {
  return createNode('rect', {
    transform: { x: 10, y: 20, width: 80, height: 60, rotation: 0 },
    fills: {
      fills: [
        {
          paint: { type: 'program', programId: fillId, inputs: {} },
          opacity: 1,
          visible: true,
        },
      ],
    },
    ...(effectId === undefined
      ? {}
      : {
          effects: {
            effects: [
              {
                type: 'program',
                programId: effectId,
                inputs: {},
                visible: true,
              },
            ],
          },
        }),
  });
}

const fillIds = (nodes: readonly BaseNode[]) =>
  nodes.flatMap((node) =>
    (node.components.fills?.fills ?? []).flatMap((fill) =>
      fill.paint.type === 'program' ? [fill.paint.programId] : [],
    ),
  );
const effectIds = (nodes: readonly BaseNode[]) =>
  nodes.flatMap((node) =>
    (node.components.effects?.effects ?? []).flatMap((effect) =>
      effect.type === 'program' ? [effect.programId] : [],
    ),
  );

/** A peer's definition this client cannot read; return a raw reader to prove preservation. */
function seedUnreadableProgram(doc: WorkspaceDoc, id: string): () => unknown {
  const stored = {
    name: 'Future',
    role: 'future-role',
    source: 'future source',
    inputs: [],
    futureKey: { kept: true },
  };
  const compact = doc.compactDocument;
  if (compact)
    compact.transact('peer', () => compact.create('program', id, stored));
  else
    doc.ydoc.transact(() => {
      const record = new Y.Map<unknown>();
      for (const [key, value] of Object.entries(stored)) record.set(key, value);
      doc.ydoc.getMap<Y.Map<unknown>>('programs').set(id, record);
    }, 'peer');
  return () => {
    if (!compact)
      return doc.ydoc.getMap<Y.Map<unknown>>('programs').get(id)?.toJSON();
    const props: Record<string, unknown> = {};
    compact.forEachProp('program', id, (key, value) => {
      props[key] = value;
    });
    return props;
  };
}

describe('materializeClipboardPrograms', () => {
  it.each(['yjs', 'compact'] as const)(
    'preserves an unreadable stored program when pasting a matching id (%s)',
    async (backend) => {
      const target = await WorkspaceTesting.open({
        workspaceId: `programs-unreadable-collision-${backend}`,
        backend,
      });
      documents.push(target);
      const readStored = seedUnreadableProgram(target, 'p1');
      const before = readStored();
      const result = materializeClipboardPrograms(
        [programNode('p1')],
        [fillProgram('p1')],
        target.programs,
      );
      expect(result.upserts).toHaveLength(1);
      const minted = result.upserts[0]!;
      expect(minted.id).not.toBe('p1');
      expect(fillIds(result.nodes)).toEqual([minted.id]);
      await target.atomic('Paste', () => {
        for (const definition of result.upserts)
          target.programs.upsert(definition);
      });
      expect(readStored()).toEqual(before);
      expect(target.programs.get(minted.id)).toEqual(minted);
    },
  );

  it('gives a pasted program whose id the target holds with a DIFFERENT source a new id, and points the copy at it', async () => {
    const target = await workspace('programs-collision-target');
    await target.doc.atomic('Fixture', () =>
      target.doc.programs.upsert(
        fillProgram('p1', 'half4 main(float2 p) { return half4(0); }'),
      ),
    );
    const captured = [fillProgram('p1')];
    const nodes = [programNode('p1')];

    const result = materializeClipboardPrograms(
      nodes,
      captured,
      target.doc.programs,
    );

    expect(result.upserts).toHaveLength(1);
    const minted = result.upserts[0]!;
    expect(minted.id).not.toBe('p1');
    expect(minted).toEqual({ ...fillProgram('p1'), id: minted.id });
    expect(fillIds(result.nodes)).toEqual([minted.id]);
    // The source node is untouched: the rewrite is on the pasted copy.
    expect(fillIds(nodes)).toEqual(['p1']);
  });

  it('rewrites every fill and effect that names a re-identified program', async () => {
    const target = await workspace('programs-collision-effects');
    await target.doc.atomic('Fixture', () => {
      target.doc.programs.upsert(
        fillProgram('p1', 'half4 main(float2 p) { return half4(0); }'),
      );
      target.doc.programs.upsert({
        ...effectProgram('e1'),
        bleed: 9,
        source: 'half4 main(float2 p) { return half4(0.25); }',
      });
    });
    const result = materializeClipboardPrograms(
      [programNode('p1', 'e1'), programNode('p1')],
      [fillProgram('p1'), effectProgram('e1')],
      target.doc.programs,
    );
    const ids = new Map(result.upserts.map((def) => [def.role, def.id]));
    expect(fillIds(result.nodes)).toEqual([ids.get('fill'), ids.get('fill')]);
    expect(effectIds(result.nodes)).toEqual([ids.get('effect')]);
  });

  it('reuses the existing definition when the target holds the id with IDENTICAL source', async () => {
    const target = await workspace('programs-identical-target');
    await target.doc.atomic('Fixture', () =>
      target.doc.programs.upsert({
        ...fillProgram('p1'),
        name: 'Renamed in target',
      }),
    );
    const nodes = [programNode('p1')];
    const result = materializeClipboardPrograms(
      nodes,
      [fillProgram('p1')],
      target.doc.programs,
    );
    expect(result.upserts).toEqual([]);
    expect(result.nodes).toBe(nodes);
  });

  it('gives a pasted effect whose id the target holds with the same source but another bleed a new id', async () => {
    const target = await workspace('programs-bleed-target');
    await target.doc.atomic('Fixture', () =>
      target.doc.programs.upsert({ ...effectProgram('e1'), bleed: 0 }),
    );
    const pasted = { ...effectProgram('e1'), bleed: 64 };
    const result = materializeClipboardPrograms(
      [programNode('p1', 'e1')],
      [pasted],
      target.doc.programs,
    );
    expect(result.upserts).toHaveLength(1);
    const minted = result.upserts[0]!;
    expect(minted.id).not.toBe('e1');
    expect(minted).toEqual({ ...pasted, id: minted.id });
    expect(effectIds(result.nodes)).toEqual([minted.id]);
  });

  it('reuses a target definition with the same source under another id', async () => {
    const target = await workspace('programs-same-hash-target');
    await target.doc.atomic('Fixture', () =>
      target.doc.programs.upsert(fillProgram('existing')),
    );
    const result = materializeClipboardPrograms(
      [programNode('p1')],
      [fillProgram('p1')],
      target.doc.programs,
    );
    expect(result.upserts).toEqual([]);
    expect(fillIds(result.nodes)).toEqual(['existing']);
  });

  it('carries a definition the target lacks under its own id', async () => {
    const target = await workspace('programs-absent-target');
    const nodes = [programNode('p1')];
    const result = materializeClipboardPrograms(
      nodes,
      [fillProgram('p1')],
      target.doc.programs,
    );
    expect(result.upserts).toEqual([fillProgram('p1')]);
    expect(result.nodes).toBe(nodes);
  });

  it('missing definition at capture time pastes the fill unchanged', async () => {
    const target = await workspace('programs-missing-target');
    const nodes = [programNode('gone')];
    const result = materializeClipboardPrograms(nodes, [], target.doc.programs);
    expect(result).toEqual({ nodes, upserts: [] });
  });

  it('skips a captured definition that fails validation and pastes the fill unchanged', async () => {
    const target = await workspace('programs-invalid-target');
    const nodes = [programNode('bad')];
    const invalid = { ...fillProgram('bad'), name: '' };
    expect(
      materializeClipboardPrograms(nodes, [invalid], target.doc.programs),
    ).toEqual({
      nodes,
      upserts: [],
    });
  });
});

describe('programs travel with copied layers', () => {
  async function copyProgramLayer() {
    const source = await workspace('programs-copy-source');
    const node = programNode('p1');
    await source.doc.atomic('Fixture', () => {
      source.doc.programs.upsert(fillProgram('p1'));
      source.page.sceneGraph.addNode(node);
    });
    const nodes = deepCloneSubtree(
      source.page.sceneGraph,
      node.id,
      'independent',
    );
    const snapshot = source.clipboard.capture(
      source.state,
      [
        {
          kind: 'subtree',
          destinationParentId: null,
          rootId: nodes[0]!.id,
          nodes,
        },
      ],
      new Map([[nodes[0]!.id, node.id]]),
    );
    return { source, snapshot };
  }

  async function paste(
    target: Awaited<ReturnType<typeof workspace>>,
    snapshot: unknown,
  ) {
    const prepared = await target.clipboard.preparePaste(
      target.state,
      snapshot,
    );
    await target.state.commit('Paste', (graph) => {
      prepared.stageResources();
      for (const item of prepared.items)
        if (item.kind === 'subtree')
          for (const node of item.nodes) graph.addNode(node, node.parentId);
    });
    return [...target.page.sceneGraph.getAllNodes().values()];
  }

  it('paste into the same file reuses the definition', async () => {
    const { source, snapshot } = await copyProgramLayer();
    const before = source.doc.programs.list();
    const pasted = await paste(source, snapshot);
    expect(source.doc.programs.list()).toEqual(before);
    expect(fillIds(pasted)).toEqual(['p1', 'p1']);
  });

  it('reserves the transfer budget for the rendered variant when its sibling uses an entire program bundle', async () => {
    const source = await workspace('variant-program-source');
    const inactiveIds = Array.from(
      { length: NATIVE_SCENE_RESOURCE_LIMITS.maxPrograms },
      (_, index) => `unused-${index}`,
    );
    const inactive = createNode('frame', {
      fills: {
        fills: inactiveIds.map(
          (id) => programNode(id).components.fills!.fills[0]!,
        ),
      },
    });
    const set = wrapVariantInComponentSet(inactive);
    const active = createNode('frame', {
      componentVariant: inactive.components.componentVariant,
      fills: programNode('visible-program').components.fills,
    });
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: active.id,
      transform: active.components.transform,
    });
    const graph = source.page.sceneGraph;
    await source.doc.atomic('Seed both variants', () => {
      for (const id of [...inactiveIds, 'visible-program'])
        source.doc.programs.upsert(fillProgram(id));
      graph.addNode(set);
      graph.addNode(inactive, set.id);
      graph.addNode(active, set.id);
      graph.addNode(instance);
    });
    const nodes = deepCloneSubtree(graph, instance.id, 'independent');
    const rootId = nodes[0]!.id;
    const snapshot = source.clipboard.capture(
      source.state,
      [{ kind: 'subtree', destinationParentId: null, rootId, nodes }],
      new Map([[rootId, instance.id]]),
    );
    await source.doc.destroy();
    const target = await workspace('variant-program-target');
    await paste(target, snapshot);
    expect(target.doc.programs.get('visible-program')).toEqual(
      fillProgram('visible-program'),
    );
    expect(target.doc.programs.has(inactiveIds[0]!)).toBe(false);
  });

  it('a paste into the same file follows a definition edited since the copy', async () => {
    const { source, snapshot } = await copyProgramLayer();
    const edited = fillProgram(
      'p1',
      'half4 main(float2 p) { return half4(0.75); }',
    );
    await source.doc.atomic('Edit program', () =>
      source.doc.programs.upsert(edited),
    );
    const pasted = await paste(source, snapshot);
    expect(source.doc.programs.list()).toEqual([edited]);
    expect(fillIds(pasted)).toEqual(['p1', 'p1']);
  });

  it('a paste into the same file restores a definition removed since the copy', async () => {
    const { source, snapshot } = await copyProgramLayer();
    await source.doc.atomic('Remove program', () =>
      source.doc.programs.remove('p1'),
    );
    await paste(source, snapshot);
    expect(source.doc.programs.get('p1')).toEqual(fillProgram('p1'));
  });

  it('a paste into the same file follows an unreadable definition written since the copy', async () => {
    const { source, snapshot } = await copyProgramLayer();
    const readStored = seedUnreadableProgram(source.doc, 'p1');
    const before = readStored();
    const pasted = await paste(source, snapshot);
    expect(fillIds(pasted)).toEqual(['p1', 'p1']);
    expect(source.doc.programs.list()).toEqual([]);
    expect(readStored()).toEqual(before);
  });

  it('refuses a paste if an unreadable definition occupies its id after preparation', async () => {
    const { snapshot } = await copyProgramLayer();
    const target = await workspace('programs-paste-late-unreadable');
    const prepared = await target.clipboard.preparePaste(
      target.state,
      snapshot,
    );
    const readStored = seedUnreadableProgram(target.doc, 'p1');
    const before = readStored();
    await expect(
      target.state.commit('Paste', () => prepared.stageResources()),
    ).rejects.toThrow(/changed before paste/);
    expect(readStored()).toEqual(before);
  });

  it('carries the definition into another file and lands it in the paste undo step', async () => {
    const { snapshot } = await copyProgramLayer();
    const target = await workspace('programs-paste-target');
    const pasted = await paste(target, snapshot);
    expect(target.doc.programs.get('p1')).toEqual(fillProgram('p1'));
    expect(fillIds(pasted)).toEqual(['p1']);
    await target.doc.undo.undo();
    expect(target.page.sceneGraph.getAllNodes().size).toBe(0);
    expect(target.doc.programs.get('p1')).toBeUndefined();
  });

  it('re-identifies a colliding definition in another file and keeps the target one', async () => {
    const { snapshot } = await copyProgramLayer();
    const target = await workspace('programs-paste-collision');
    const theirs = fillProgram(
      'p1',
      'half4 main(float2 p) { return half4(0); }',
    );
    await target.doc.atomic('Fixture', () =>
      target.doc.programs.upsert(theirs),
    );
    const pasted = await paste(target, snapshot);
    const [minted] = fillIds(pasted);
    expect(minted).not.toBe('p1');
    expect(target.doc.programs.get('p1')).toEqual(theirs);
    expect(target.doc.programs.get(minted!)).toEqual({
      ...fillProgram('p1'),
      id: minted,
    });
  });
});
