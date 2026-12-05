import { afterEach, describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { listDocumentComponents } from '@/features/editor/core/components/documentComponents';
import {
  removeComponentFolder,
  renameComponent,
  renameComponentFolder,
} from '@/features/editor/core/operations/component-nodes/componentFolders';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { openEditorDoc } from '../../../../_editorDoc';

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

async function docWith(names: readonly string[]) {
  const opened = await openEditorDoc('component-folders');
  cleanup = opened.cleanup;
  const other = opened.doc.getPage(opened.doc.addPage('Library'))!;
  names.forEach((name, index) =>
    (index % 2 ? other.sceneGraph : opened.graph).addNode({
      ...createTestNode('frame', {
        componentSet: { defaultVariantId: 'v', variantAxes: [] },
      }),
      name,
    }),
  );
  const names_ = () =>
    listDocumentComponents(opened.doc)
      .map((entry) => entry.name)
      .sort();
  return { doc: opened.doc, names: names_ };
}

describe('component folders', () => {
  it('renames a folder with everything under it, across pages, in one undo step', async () => {
    const { doc, names } = await docWith([
      'Forms/Input',
      'Forms/Inputs/Text',
      'Formsy/Other',
      'Card',
    ]);
    const result = await renameComponentFolder(
      doc,
      listDocumentComponents(doc),
      'Forms',
      'Fields',
    );
    expect(result.ok).toBe(true);
    expect(names()).toEqual([
      'Card',
      'Fields/Input',
      'Fields/Inputs/Text',
      'Formsy/Other',
    ]);
    await doc.undo.undo();
    expect(names()).toEqual([
      'Card',
      'Forms/Input',
      'Forms/Inputs/Text',
      'Formsy/Other',
    ]);
  });

  it('queues a folder rename behind an already submitted workspace action', async () => {
    const { doc, names } = await docWith(['Forms/Input', 'Forms/Inputs/Text']);
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const earlier = runWorkspaceAction(
      doc,
      'Earlier workspace action',
      () => hold,
    );
    const rename = renameComponentFolder(
      doc,
      listDocumentComponents(doc),
      'Forms',
      'Fields',
    );

    await Promise.resolve();
    const namesWhilePending = names();
    release();
    await earlier;

    expect(namesWhilePending).toEqual(['Forms/Input', 'Forms/Inputs/Text']);
    await expect(rename).resolves.toEqual({ ok: true });
    expect(names()).toEqual(['Fields/Input', 'Fields/Inputs/Text']);
    await doc.undo.undo();
    expect(names()).toEqual(['Forms/Input', 'Forms/Inputs/Text']);
  });

  it('removes a folder by moving its contents up', async () => {
    const { doc, names } = await docWith(['A/B/One', 'A/B/C/Two', 'A/Three']);
    await removeComponentFolder(doc, listDocumentComponents(doc), 'A/B');
    expect(names()).toEqual(['A/C/Two', 'A/One', 'A/Three']);
    await removeComponentFolder(doc, listDocumentComponents(doc), 'A');
    expect(names()).toEqual(['C/Two', 'One', 'Three']);
  });

  it('renames a component inside its folder and refuses a slash', async () => {
    const { doc, names } = await docWith(['Buttons/Primary']);
    const [entry] = listDocumentComponents(doc);
    expect((await renameComponent(doc, entry!, ' Main ')).ok).toBe(true);
    expect(names()).toEqual(['Buttons/Main']);
    expect((await renameComponent(doc, entry!, 'a/b')).ok).toBe(false);
    expect((await renameComponent(doc, entry!, '  ')).ok).toBe(false);
  });
});
