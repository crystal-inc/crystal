/**
 * The editor's own Layers tree and Properties panel for the agent-build
 * scene, rendered by the product with a real document: the scene's design,
 * read from its .crystal text the way the agent writes it, opened in the
 * product's in-memory workspace (the harness its own DOM tests use).
 *
 * The design is written as the agent builds it, one edit at a time, and the
 * tree is taken after each, as the editor lists it then: a frame the agent
 * adds arrives folded, as every new container does; the designer has opened
 * the page's frame. Then the Pro card is selected as a click on the canvas
 * selects, so the tree opens down to it on its own, and the Properties panel
 * shows it.
 *
 * Run by kit.renderInEditor, inside the product's `dom` test project. Reads
 * SCENE_CAPTURE_DESIGN (the .crystal text), SCENE_CAPTURE_EDITS (JSON: per
 * edit, the ids of the layers not yet written, and the rows opened after it)
 * and SCENE_CAPTURE_SELECT; writes { edits: string[], selected, properties }
 * to SCENE_CAPTURE_OUT.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import {
  applyPatch,
  diff,
  fromWorkspace,
  parse,
  withoutNode,
  type CrystalDocument,
} from '@repo/crystal-format';
import { nodeSceneTarget } from '@repo/engine/scene';
import type { WorkspaceDoc } from '@repo/workspace';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { Layers } from '@/features/editor/ui/layers';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { renderWithDoc } from '@test/_test-utils';

interface Edit {
  /** Layers this edit has not written yet. */
  missing: string[];
  /** Rows the designer opens once it lands. */
  open?: string[];
}

const env = (name: string) => {
  const value = process.env[`SCENE_CAPTURE_${name}`];
  if (!value) throw new Error(`SCENE_CAPTURE_${name} is not set`);
  return value;
};

async function write(doc: WorkspaceDoc, design: CrystalDocument) {
  await applyPatch(doc, diff(fromWorkspace(doc), design), {
    label: 'Agent edit',
    authority: { kind: 'user' },
  });
}

it('renders the scene panels', async () => {
  const parsed = parse(await readFile(env('DESIGN'), 'utf8'), {
    mode: 'strict',
  });
  if (!parsed.ok)
    throw new Error(
      `The scene design does not parse: ${JSON.stringify(parsed.diagnostics)}`,
    );
  const edits = JSON.parse(env('EDITS')) as Edit[];
  const upTo = (edit: Edit) => edit.missing.reduce(withoutNode, parsed.doc);

  let opened: WorkspaceDoc | undefined;
  const { container } = await renderWithDoc(
    <>
      <div data-capture='layers'>
        <Layers.Provider>
          <Layers.Tree />
        </Layers.Provider>
      </div>
      <div data-capture='properties'>
        <PrimaryPropertiesPanel />
      </div>
    </>,
    {
      // The first edit makes the page itself, so it lands before the tree
      // binds to that page's graph; the others arrive into a live tree.
      setup: async (doc) => {
        opened = doc;
        await write(doc, upTo(edits[0]!));
        attachSceneGraph(doc.getPages()[0]!.sceneGraph);
      },
    },
  );
  const doc = opened!;
  const part = (name: string) =>
    container.querySelector(`[data-capture='${name}']`)!.innerHTML;

  const trees: string[] = [];
  for (const [index, edit] of edits.entries()) {
    if (index > 0) await act(() => write(doc, upTo(edit)));
    for (const name of edit.open ?? []) {
      const row = await screen.findByRole('treeitem', { name });
      act(() => {
        fireEvent.keyDown(row, { key: 'ArrowRight' });
      });
      await waitFor(() =>
        expect(row.getAttribute('aria-expanded')).toBe('true'),
      );
    }
    trees.push(part('layers'));
  }

  // Selected as a click on the canvas selects: one interaction, committed.
  act(() => {
    const selection = useSelectionStore.getState();
    const finish = selection.beginSelectionInteraction();
    selection.setSelection([nodeSceneTarget(env('SELECT'))], 'preview');
    finish(true);
  });
  await waitFor(() =>
    expect(
      container.querySelector('[role="treeitem"][aria-selected="true"]'),
    ).toBeTruthy(),
  );
  await waitFor(() =>
    expect(
      container.querySelector('[data-properties-panel]')?.textContent,
    ).toBeTruthy(),
  );
  await writeFile(
    env('OUT'),
    JSON.stringify({
      edits: trees,
      selected: part('layers'),
      properties: part('properties'),
    }),
  );
});
