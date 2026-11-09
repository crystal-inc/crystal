import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createNode,
  hydrateTextFragment,
  readPlainText,
} from '@repo/engine/nodes';
import { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import {
  configureWorkspaceBackend,
  defaultWorkspaceBackend,
} from '../../src/design-document/workspaceBackend';
import { createDurabilityRig } from './_durabilityRig';

const rigs: ReturnType<typeof createDurabilityRig>[] = [];
function storageRig() {
  const rig = createDurabilityRig();
  rigs.push(rig);
  return rig;
}
afterEach(async () => {
  await Promise.all(rigs.splice(0).map((rig) => rig.destroy()));
});
async function addText(doc: WorkspaceDoc, value: string) {
  const graph = doc.getPages()[0]!.sceneGraph;
  const node = createNode('text');
  await doc.atomic('Add text', () => {
    graph.addNode(node);
    graph.editTextBody(node.id, (body) => body.setPlainText(value));
  });
  return node.id;
}
function plain(doc: WorkspaceDoc, id: string) {
  const body = doc.getPages()[0]!.sceneGraph.textBodyFragment(id);
  return body ? readPlainText(body) : undefined;
}

describe('native durability with the current document model', () => {
  it('retains an already arriving body edit while disk backpressure pauses new authoring', async () => {
    const rig = storageRig();
    const doc = await rig.open();
    const id = await addText(doc, 'Before');
    const graph = doc.getPages()[0]!.sceneGraph;
    const body = graph.textBodyFragment(id)!;
    rig.failNextWrite('not-committed');
    doc.renamePage(doc.getPages()[0]!.id, 'Accepted before pause');
    await vi.waitFor(() =>
      expect(rig.provider.getSnapshot().phase).toBe('blocked'),
    );
    expect(() => doc.renamePage(doc.getPages()[0]!.id, 'Refused')).toThrow();
    expect(() =>
      hydrateTextFragment(body, {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Already arriving' }],
          },
        ],
      }),
    ).not.toThrow();
    expect(plain(doc, id)).toBe('Already arriving');
    await doc.flushPersistence();
    expect(plain(await rig.reopen(), id)).toBe('Already arriving');
    expect(rig.prefixHasMissingStructs).not.toContain(true);
  });

  it('persists per-node text bodies and current history undo/redo through a cold open', async () => {
    const rig = storageRig();
    const doc = await rig.open();
    const id = await addText(doc, 'Before');
    await doc.atomic('Edit text', () =>
      doc
        .getPages()[0]!
        .sceneGraph.editTextBody(id, (body) => body.setPlainText('After')),
    );
    await doc.undo.undoAsync();
    expect(plain(doc, id)).toBe('Before');
    await doc.undo.redoAsync();
    expect(plain(doc, id)).toBe('After');
    await doc.flushPersistence();
    expect(plain(await rig.reopen(), id)).toBe('After');
    expect(rig.prefixHasMissingStructs).not.toContain(true);
  });

  it('rolls back a failed asynchronous body action before its state reaches the durable copy', async () => {
    const rig = storageRig();
    const doc = await rig.open();
    const id = await addText(doc, 'Kept');
    let edited = false;
    await expect(
      doc.atomic('Fail late', async () => {
        doc
          .getPages()[0]!
          .sceneGraph.editTextBody(id, (body) => body.setPlainText('Partial'));
        edited = true;
        await Promise.resolve();
        throw new Error('abort the action');
      }),
    ).rejects.toThrow('Fail late');
    expect(edited).toBe(true);
    expect(plain(doc, id)).toBe('Kept');
    await doc.flushPersistence();
    expect(plain(await rig.reopen(), id)).toBe('Kept');
    expect(rig.prefixHasMissingStructs).not.toContain(true);
  });

  it('remains usable with correct history when storage refuses to begin an action', async () => {
    const rig = storageRig();
    const doc = await rig.open();
    const page = doc.getPages()[0]!;
    const originalName = page.name;
    await doc.atomic('Earlier', () => doc.renamePage(page.id, 'Earlier edit'));
    await doc.undo.undoAsync();
    expect(doc.getPage(page.id)?.name).toBe(originalName);
    const begin = vi
      .spyOn(rig.provider, 'beginAtomic')
      .mockImplementationOnce(() => {
        throw new Error('storage refused the action');
      });
    await expect(
      doc.atomic('Refused', () => doc.renamePage(page.id, 'Never written')),
    ).rejects.toMatchObject({ rolledBack: true, cleanupErrors: [] });
    expect(doc.getPage(page.id)?.name).toBe(originalName);
    begin.mockRestore();
    await doc.undo.redoAsync();
    expect(doc.getPage(page.id)?.name).toBe('Earlier edit');
    await doc.undo.undoAsync();
    await doc.atomic('Retry', () =>
      doc.renamePage(page.id, 'Saved after retry'),
    );
    await doc.undo.undoAsync();
    expect(doc.getPage(page.id)?.name).toBe(originalName);
    await doc.undo.redoAsync();
    await doc.flushPersistence();
    expect((await rig.reopen()).getPage(page.id)?.name).toBe(
      'Saved after retry',
    );
  });

  it('keeps a Yjs storage binding in its declared format while the hosted default is compact', async () => {
    const previous = defaultWorkspaceBackend();
    let hosted: WorkspaceDoc | undefined;
    configureWorkspaceBackend('compact');
    try {
      const rig = storageRig();
      const native = await rig.open();
      expect(native.backend).toBe('yjs');
      const id = await addText(native, 'Native text');
      await native.flushPersistence();
      hosted = await WorkspaceDoc.open({ workspaceId: crypto.randomUUID() });
      expect(hosted.backend).toBe('compact');
      const reopened = await rig.reopen();
      expect(reopened.backend).toBe('yjs');
      expect(plain(reopened, id)).toBe('Native text');
    } finally {
      configureWorkspaceBackend(previous);
      await hosted?.destroy();
    }
  });

  it('rejects an explicitly incompatible format before opening the Yjs storage binding', async () => {
    let opened = false;
    await expect(
      WorkspaceDoc.open({
        workspaceId: crypto.randomUUID(),
        backend: 'compact',
        storage: {
          poolKey: crypto.randomUUID(),
          create: () => {
            opened = true;
            throw new Error('incompatible factory must not run');
          },
        },
      }),
    ).rejects.toMatchObject({
      code: 'WorkspacePersistenceFailed',
      stage: 'construction',
    });
    expect(opened).toBe(false);
  });
});
