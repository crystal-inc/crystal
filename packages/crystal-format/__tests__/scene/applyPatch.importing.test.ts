import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { SourceImportIR } from '@repo/engine/import';
import type { WorkspaceDoc } from '@repo/workspace';
import { beginPlaceholderImport } from '@repo/workspace/operations';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { CrystalNode } from '../../src/model/types';
import { applyPatch } from '../../src/scene/applyPatch';
import { fromWorkspace } from '../../src/scene/fromWorkspace';
import { print } from '../../src/text/print';
import { readWindow } from '../../src/window/window';

let doc: WorkspaceDoc;
afterEach(async () => { await doc?.destroy(); });

const slices = { budgetMs: 0, yield: async () => {} };
const agent = { kind: 'agent' } as const;

function ir(): SourceImportIR {
  const page = createNode('frame', { transform: { x: 0, y: 0, width: 1440, height: 2000 } });
  page.id = 'content';
  page.name = 'Body';
  const hero = createNode('rect', { transform: { x: 0, y: 0, width: 1440, height: 600 } });
  hero.id = 'hero';
  hero.parentId = 'content';
  return {
    pages: [{ meta: { name: 'Imported' }, nodes: [page, hero], rootIds: ['content'], imageNodeAssets: new Map() }],
    assets: new Map(),
    warnings: [],
  };
}

const child = (id: string, pageId: string, parentId: string | null): CrystalNode => ({
  id, type: 'rect', pageId, parentId, attrs: { name: id, x: 0, y: 0, w: 10, h: 10 }, text: null,
});

async function importing() {
  doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const job = await beginPlaceholderImport(doc, {
    label: 'Import web page',
    pageId: page.id,
    frame: { x: 0, y: 0, width: 1440, height: 3600, name: 'example.com' },
  });
  return { page: page.id, job, frame: job.placeholderIds()[0]! };
}

describe('an import in progress, as an agent reads and writes the document', () => {
  it('prints its frame as importing, in the document and in a read window', async () => {
    const { page, job, frame } = await importing();
    const text = print(fromWorkspace(doc));
    expect(text).toContain('name="example.com (importing…)"');
    const window = readWindow(fromWorkspace(doc), { pageId: page, focusIds: [frame], maxChars: 10_000 });
    expect(window.text).toContain('name="example.com (importing…)"');
    job.cancel();
  });

  it('refuses an agent writing into, renaming or removing the frame, and its hidden content', async () => {
    const { page, job, frame } = await importing();
    await job.place(ir(), slices);
    await job.write(slices);
    const result = await applyPatch(doc, [
      { op: 'add', node: child('note', page, frame), index: 0 },
      { op: 'set', id: frame, attrs: { name: 'Landing' }, unset: [] },
      { op: 'add', node: child('loose', page, null), index: 0 },
      { op: 'move', id: 'loose', pageId: page, parentId: frame, index: 0 },
      { op: 'set', id: 'hero', attrs: { h: 10 }, unset: [] },
      { op: 'remove', id: frame },
    ], { label: 'Agent', authority: agent });
    expect(result.rejected.map((rejection) => [rejection.reason, rejection.id])).toEqual([
      ['not-allowed', 'note'],
      ['not-allowed', frame],
      ['not-allowed', 'loose'],
      ['not-allowed', 'hero'],
      ['not-allowed', frame],
    ]);
    expect(result.rejected[0]!.message).toContain('still being imported');
    expect(result.applied).toBe(1);
    // A user's own edit is never refused.
    const user = await applyPatch(doc, [{ op: 'add', node: child('mine', page, frame), index: 0 }], { label: 'User' });
    expect(user.rejected).toEqual([]);
    job.cancel();
  });

  it('lets an agent write into the page once the import is revealed', async () => {
    const { page, job } = await importing();
    await job.place(ir(), slices);
    await job.write(slices);
    job.reveal();
    expect(print(fromWorkspace(doc))).not.toContain('(importing…)');
    const result = await applyPatch(doc, [{ op: 'add', node: child('note', page, 'content'), index: 0 }], { label: 'Agent', authority: agent });
    expect(result.rejected).toEqual([]);
  });
});
