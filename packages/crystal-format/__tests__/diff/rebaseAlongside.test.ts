import { afterEach, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { diff } from '../../src/diff/diff';
import { applyPatchToModel } from '../../src/diff/applyToModel';
import { rebaseAlongside } from '../../src/diff/rebaseAlongside';
import { emptyDocument } from '../../src/model/document';
import { parse } from '../../src/text/parse';
import { fromWorkspace } from '../../src/scene/fromWorkspace';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});

const design = `<Crystal version="1" baseFontSize={16}>
<Page id="imported-page" name="Home">
<Frame id="hero" name="Hero" x={0} y={0} w={200} h={100}>
<Rect id="badge" name="Badge" x={10} y={10} w={20} h={20} />
</Frame>
</Page>
<Page id="imported-notes" name="Notes">
</Page>
</Crystal>
`;

function parsedDesign() {
  const parsed = parse(design, { mode: 'strict' });
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  return parsed.doc;
}

it('adds the design alongside a document the user changed, removing nothing of it', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'alongside-current' });
  docs.push(doc);
  doc.addPage('Scratch');
  await doc.atomic('user edit', () => {
    const graph = doc.getPages()[0]!.sceneGraph;
    graph.addNode(
      { ...createTestNode('rect'), id: 'mine', name: 'Mine' },
      null,
    );
  });
  const target = parsedDesign();
  const current = fromWorkspace(doc);
  const merged = applyPatchToModel(
    current,
    rebaseAlongside(diff(emptyDocument(), target), current),
  );
  for (const page of current.pages) expect(merged.pages).toContainEqual(page);
  for (const [id, node] of current.nodes)
    expect(merged.nodes.get(id)).toStrictEqual(node);
  for (const [id, node] of target.nodes)
    expect(merged.nodes.get(id)).toStrictEqual(node);
  expect(merged.pages.map((page) => page.id)).toEqual(
    expect.arrayContaining(['imported-page', 'imported-notes']),
  );
});

it('keeps what the document already holds under an imported id', () => {
  const target = parsedDesign();
  const hero = target.nodes.get('hero')!;
  const current = applyPatchToModel(
    emptyDocument(),
    diff(emptyDocument(), target),
  );
  const edited = {
    ...current,
    nodes: new Map(current.nodes).set('hero', {
      ...hero,
      attrs: { ...hero.attrs, name: 'Renamed by the user' },
    }),
  };
  const merged = applyPatchToModel(
    edited,
    rebaseAlongside(diff(emptyDocument(), target), edited),
  );
  expect(merged.nodes.get('hero')?.attrs.name).toBe('Renamed by the user');
  expect(merged.nodes.size).toBe(edited.nodes.size);
});
