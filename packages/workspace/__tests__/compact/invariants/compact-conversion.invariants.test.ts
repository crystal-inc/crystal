/**
 * Property test: a Yjs workspace converted to the compact model reads the
 * same through `CompactSceneGraph` as through the Yjs `SceneGraph` —
 * directly from the converted state, and through a CDS2 snapshot opened
 * lazily (pages decoded on demand).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { encodeSnapshot } from '@repo/document-ops';
import { CompactDocument, CompactSceneGraph } from '@repo/engine/compact';
import { WorkspaceTesting } from '../../../src/testing';
import { compactFromWorkspaceDoc } from '../../../src/compact/compactFromWorkspace';
import { edit } from './_compactArbitraries';
import {
  applyEdit,
  deterministic,
  graphState,
  type Edit,
} from './_compactWorlds';

let serial = 0;
const converted = { nodes: 0, texts: 0 };

async function check(edits: readonly Edit[], pages: number): Promise<void> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `compact-conversion-${serial++}`,
  });
  try {
    for (let page = 1; page < pages; page++) doc.addPage(`Page ${page + 1}`);
    const graphs = doc.getPages().map((page) => page.sceneGraph);
    edits.forEach((step, index) =>
      deterministic(index + 1, () => {
        try {
          applyEdit(graphs[0]!, 'local', step);
        } catch {
          // A writer refusing an edit is the same in both models; skip it.
        }
      }),
    );
    // Other pages hold a few nodes of their own (ids are global in the
    // compact model, so they are page-qualified).
    graphs.slice(1).forEach((graph, page) =>
      deterministic(1000 + page, () => {
        for (const step of edits.slice(0, 4)) {
          if (step.kind !== 'add') continue;
          try {
            applyEdit(graph, 'local', { ...step, id: `p${page}-${step.id}` });
          } catch {
            // as above
          }
        }
      }),
    );
    const { state } = compactFromWorkspaceDoc(doc, 5);
    converted.nodes += [...state.ids('node')].length;
    converted.texts += [...state.ids('node')].filter(
      (id) => state.textUpdates(id).length > 0,
    ).length;
    const direct = new CompactDocument(state);
    const lazy = CompactDocument.fromSnapshot(encodeSnapshot(state));
    for (const page of doc.getPages()) {
      const expected = graphState(page.sceneGraph);
      expect(
        graphState(new CompactSceneGraph(direct, page.id)),
        `page ${page.id}`,
      ).toEqual(expected);
      expect(
        graphState(new CompactSceneGraph(lazy, page.id)),
        `lazy page ${page.id}`,
      ).toEqual(expected);
    }
  } finally {
    await doc.destroy();
  }
}

describe('compactFromWorkspaceDoc', () => {
  it('converts a workspace the compact graph reads identically (direct and lazy CDS2)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(edit, { minLength: 3, maxLength: 30 }),
        fc.integer({ min: 1, max: 3 }),
        (edits, pages) => check(edits, pages),
      ),
      { numRuns: 150 },
    );
    // The sequences really build scenes (with text bodies) to convert.
    expect(converted.nodes).toBeGreaterThan(100);
    expect(converted.texts).toBeGreaterThan(10);
  }, 300_000);
});
