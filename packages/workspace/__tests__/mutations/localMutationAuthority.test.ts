import * as Y from 'yjs';
import { SYS_NAME, SYS_INDEX } from '@repo/engine/scene';
import { bindWorkspaceRoots } from '../../src/doc/workspaceRoots';
import { createTestNode } from '@repo/engine/testing';
import { afterEach, expect, it } from 'vitest';
import { installLocalMutationGuard } from '@repo/engine/scene';
import { WorkspaceTesting } from '../../src/testing';
import type { WorkspaceDoc } from '../../src/doc/WorkspaceDoc';
const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});
it('queued Undo checks permission when executed and async revocation rolls back with original history intact', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  const page = doc.getPages()[0]!;
  page.sceneGraph.addNode({
    ...createTestNode('rect'),
    id: 'node',
    name: 'Original',
  });
  doc.undo.clear();
  await doc.atomic('Rename node', () =>
    page.sceneGraph.updateNode('node', { name: 'Saved' }),
  );
  const previousDeleteFilter = doc.undo.manager.deleteFilter;
  let editable = true;
  const release = installLocalMutationGuard(doc.ydoc, () => {
    if (!editable) throw new Error('denied');
  });
  let unblock!: () => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const pending = doc.atomic('Interrupted page rename', async () => {
    page.sceneGraph.updateNode('node', { name: 'Temporary' });
    entered();
    await new Promise<void>((resolve) => {
      unblock = resolve;
    });
  });
  await started;
  const undo = doc.undo.undoAsync();
  editable = false;
  unblock();
  await expect(pending).rejects.toThrow();
  await expect(undo).rejects.toThrow('denied');
  expect(page.sceneGraph.getNode('node')?.name).toBe('Saved');
  expect(doc.undo.peekUndoLabel()).toBe('Rename node');
  expect(doc.undo.manager.deleteFilter).toBe(previousDeleteFilter);
  release();
});

async function revokeDuring(
  doc: WorkspaceDoc,
  write: () => void | Promise<void>,
) {
  let allowed = true;
  const release = installLocalMutationGuard(doc.ydoc, () => {
    if (!allowed) throw new Error('denied');
  });
  try {
    await expect(
      doc.atomic('Revoked action', async () => {
        await write();
        allowed = false;
      }),
    ).rejects.toThrow();
    expect(allowed, 'the action must reach the permission revocation').toBe(
      false,
    );
  } finally {
    release();
  }
}
it('rolls back the actual raw page rename when access changes before asynchronous commit', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  const page = doc.getPages()[0]!;
  doc.renamePage(page.id, 'Saved');
  await revokeDuring(doc, async () => {
    doc.renamePage(page.id, 'Temporary');
    await doc.atomic('Nested rename', () =>
      doc.renamePage(page.id, 'Temporary again'),
    );
  });
  expect(doc.getPage(page.id)?.name).toBe('Saved');
});
it.each([
  'create-page',
  'delete-page',
  'create-group',
  'delete-group',
] as const)(
  'compensates raw atomic structural %s after revocation',
  async (operation) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    docs.push(doc);
    const page = doc.getPages()[0]!;
    const secondId = doc.addPage('Second');
    const group =
      operation === 'delete-group'
        ? doc.addPageGroup('Original', 'gray', [page.id])
        : undefined;
    const before = {
      pages: doc
        .getPages()
        .map((p) => ({ id: p.id, name: p.name, groupId: p.groupId })),
      groups: doc.getPageGroups(),
    };
    await revokeDuring(doc, () => {
      if (operation === 'create-page') doc.addPage('Temporary');
      if (operation === 'delete-page') doc.removePage(secondId);
      if (operation === 'create-group')
        doc.addPageGroup('Temporary', 'gray', [page.id]);
      if (operation === 'delete-group') doc.ungroupPageGroup(group!);
    });
    expect({
      pages: doc
        .getPages()
        .map((p) => ({ id: p.id, name: p.name, groupId: p.groupId })),
      groups: doc.getPageGroups(),
    }).toEqual(before);
  },
);

it('preserves remote same-value metadata and other-key edits while restoring only local scalars', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  const page = doc.getPages()[0]!;
  doc.renamePage(page.id, 'Saved');
  const group = doc.addPageGroup('Group', 'gray', [page.id]);
  await revokeDuring(doc, () => {
    doc.renamePage(page.id, 'Remote wins');
    doc.renamePageGroup(group, 'Temporary group');
    doc.setPageGroupColor(group, 'blue');
    const peer = new Y.Doc();
    try {
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc.ydoc));
      const vector = Y.encodeStateVector(doc.ydoc);
      const roots = bindWorkspaceRoots(peer);
      peer.transact(() => {
        roots.pages.get(page.id)!.set(SYS_NAME, 'Remote wins');
        roots.pageGroups.get(group)!.set(SYS_INDEX, 'remote-index');
      });
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer, vector));
    } finally {
      peer.destroy();
    }
  });
  expect(doc.getPage(page.id)?.name).toBe('Remote wins');
  expect(doc.getPageGroups()[0]).toMatchObject({
    name: 'Group',
    color: 'gray',
    index: 'remote-index',
  });
  await doc.atomic('Next committed action', () =>
    doc.renamePage(page.id, 'Committed'),
  );
  await revokeDuring(doc, () => doc.renamePageGroup(group, 'Later temporary'));
  expect(doc.getPage(page.id)?.name).toBe('Committed');
});
it('restores node-bearing deleted pages and mixed structural/node edits without corrupting user history', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  const page = doc.getPages()[0]!;
  const other = doc.addPage('Other');
  page.sceneGraph.addNode({
    ...createTestNode('rect'),
    id: 'existing',
    name: 'Original',
  });
  doc.undo.clear();
  await doc.atomic('Saved node', () =>
    page.sceneGraph.updateNode('existing', { name: 'Saved' }),
  );
  await revokeDuring(doc, () => {
    page.sceneGraph.updateNode('existing', { name: 'Temporary' });
    doc.removePage(page.id);
    const added = doc.addPage('Temporary page');
    doc.getPage(added)!.sceneGraph.addNode({
      ...createTestNode('rect'),
      id: 'new',
      name: 'New',
    });
    doc.renamePage(other, 'Temporary other');
  });
  expect(doc.getPages().map((p) => p.name)).toEqual(['Page 1', 'Other']);
  expect(doc.getPage(page.id)!.sceneGraph.getNode('existing')?.name).toBe(
    'Saved',
  );
  expect(doc.undo.peekUndoLabel()).toBe('Saved node');
  await doc.undo.undoAsync();
  expect(doc.getPage(page.id)!.sceneGraph.getNode('existing')?.name).toBe(
    'Original',
  );
});
it('preserves a concurrent remote page and isolates compensation from another live document', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  const other = await WorkspaceTesting.open({
    workspaceId: crypto.randomUUID(),
  });
  docs.push(other);
  const page = doc.getPages()[0]!;
  await revokeDuring(doc, async () => {
    doc.addPage('Temporary');
    const peer = new Y.Doc();
    try {
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc.ydoc));
      const vector = Y.encodeStateVector(doc.ydoc);
      const pages = bindWorkspaceRoots(peer).pages;
      const remote = pages.get(page.id)!.clone();
      remote.set(SYS_NAME, 'Remote');
      pages.set('remote-page', remote);
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer, vector));
    } finally {
      peer.destroy();
    }
    await other.atomic('Independent', () =>
      other.renamePage(other.getPages()[0]!.id, 'Independent'),
    );
  });
  expect(doc.getPages().map((p) => p.name)).toEqual(['Page 1', 'Remote']);
  expect(other.getPages()[0]!.name).toBe('Independent');
});

it.each(['page', 'group'] as const)(
  'restores earlier scalar rename when a later %s deletion is compensated',
  async (kind) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    docs.push(doc);
    const page = doc.getPages()[0]!;
    const group = doc.addPageGroup('Saved group', 'gray', [page.id]);
    doc.renamePage(page.id, 'Saved page');
    await revokeDuring(doc, () => {
      if (kind === 'page') {
        doc.renamePage(page.id, 'Temporary page');
        doc.removePage(page.id);
      } else {
        doc.renamePageGroup(group, 'Temporary group');
        doc.ungroupPageGroup(group);
      }
    });
    expect(doc.getPage(page.id)?.name).toBe('Saved page');
    expect(doc.getPageGroups()[0]?.name).toBe('Saved group');
  },
);

it('preserves the remote scalar winner through later local deletion and structural restoration', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  const page = doc.getPages()[0]!;
  await revokeDuring(doc, () => {
    doc.renamePage(page.id, 'Same-value remote winner');
    const peer = new Y.Doc();
    try {
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc.ydoc));
      const vector = Y.encodeStateVector(doc.ydoc);
      bindWorkspaceRoots(peer)
        .pages.get(page.id)!
        .set(SYS_NAME, 'Same-value remote winner');
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer, vector));
    } finally {
      peer.destroy();
    }
    doc.removePage(page.id);
  });
  expect(doc.getPage(page.id)?.name).toBe('Same-value remote winner');
});

it('uses a concurrent remote scalar as the rollback baseline for later local writes', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  const page = doc.getPages()[0]!;
  await revokeDuring(doc, () => {
    doc.renamePage(page.id, 'First local');
    const peer = new Y.Doc();
    try {
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc.ydoc));
      const vector = Y.encodeStateVector(doc.ydoc);
      bindWorkspaceRoots(peer)
        .pages.get(page.id)!
        .set(SYS_NAME, 'Remote baseline');
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer, vector));
    } finally {
      peer.destroy();
    }
    doc.renamePage(page.id, 'Second local');
  });
  expect(doc.getPage(page.id)?.name).toBe('Remote baseline');
});

it('keeps remote-authored contents on a page created during the rejected local action', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  let created = '';
  await revokeDuring(doc, () => {
    created = doc.addPage('Local page');
    const peer = new Y.Doc();
    try {
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc.ydoc));
      const vector = Y.encodeStateVector(doc.ydoc);
      bindWorkspaceRoots(peer).pages.get(created)!.set(SYS_NAME, 'Remote page');
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer, vector));
    } finally {
      peer.destroy();
    }
  });
  expect(doc.getPage(created)?.name).toBe('Remote page');
});

it('compensates a single Yjs transaction containing both structure and node edits without undoing earlier history', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  const page = doc.getPages()[0]!;
  page.sceneGraph.addNode({
    ...createTestNode('rect'),
    id: 'node',
    name: 'Original',
  });
  doc.undo.clear();
  await doc.atomic('Saved', () =>
    page.sceneGraph.updateNode('node', { name: 'Saved' }),
  );
  await revokeDuring(doc, () =>
    doc.ydoc.transact(() => {
      page.sceneGraph.updateNode('node', { name: 'Temporary' });
      doc.addPage('Temporary page');
    }, doc),
  );
  expect(page.sceneGraph.getNode('node')?.name).toBe('Saved');
  expect(doc.getPages()).toHaveLength(1);
  expect(doc.undo.peekUndoLabel()).toBe('Saved');
  await doc.undo.undoAsync();
  expect(page.sceneGraph.getNode('node')?.name).toBe('Original');
});

it('keeps a remote node and its required page scaffold when rolling back local page creation', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  let created = '';
  await revokeDuring(doc, async () => {
    created = doc.addPage('Local page');
    doc.getPage(created)!.sceneGraph.addNode({
      ...createTestNode('rect'),
      id: 'denied-local-node',
      name: 'Local sibling',
    });
    const peer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: crypto.randomUUID() },
      Y.encodeStateAsUpdate(doc.ydoc),
    );
    docs.push(peer);
    const vector = Y.encodeStateVector(doc.ydoc);
    peer.getPage(created)!.sceneGraph.addNode({
      ...createTestNode('rect'),
      id: 'remote-node',
      name: 'Remote node',
    });
    Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc, vector));
    doc.renamePage(created, 'Denied local rename');
  });
  expect(doc.getPage(created)!.sceneGraph.getNode('remote-node')?.name).toBe(
    'Remote node',
  );
  expect(
    doc.getPage(created)!.sceneGraph.getNode('denied-local-node'),
  ).toBeUndefined();
  expect(doc.getPage(created)!.name).toBe('Local page');
});

it('does not retain a denied local page for a remote deletion with no surviving remote content', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  let created = '';
  await revokeDuring(doc, async () => {
    created = doc.addPage('Local page');
    doc
      .getPage(created)!
      .sceneGraph.addNode({ ...createTestNode('rect'), id: 'local-node' });
    const peer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: crypto.randomUUID() },
      Y.encodeStateAsUpdate(doc.ydoc),
    );
    docs.push(peer);
    const vector = Y.encodeStateVector(doc.ydoc);
    peer.getPage(created)!.sceneGraph.removeNode('local-node');
    Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc, vector));
  });
  expect(doc.getPage(created)).toBeUndefined();
});

it.each(['page', 'group'] as const)(
  'removes rejected local %s after its remote dependency is inserted then remotely deleted',
  async (kind) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    docs.push(doc);
    const original = doc.getPages()[0]!;
    original.sceneGraph.addNode({
      ...createTestNode('rect'),
      id: 'history',
      name: 'Original',
    });
    doc.undo.clear();
    await doc.atomic('Saved history', () =>
      original.sceneGraph.updateNode('history', { name: 'Saved' }),
    );
    await doc.undo.undoAsync();
    let created = '';
    await revokeDuring(doc, async () => {
      created =
        kind === 'page'
          ? doc.addPage('Denied page')
          : doc.addPageGroup('Denied group', 'gray', [original.id]);
      const peer = await WorkspaceTesting.openFromUpdate(
        { workspaceId: crypto.randomUUID() },
        Y.encodeStateAsUpdate(doc.ydoc),
      );
      docs.push(peer);
      let vector = Y.encodeStateVector(doc.ydoc);
      if (kind === 'page')
        peer.getPage(created)!.sceneGraph.addNode({
          ...createTestNode('rect'),
          id: 'transient-remote',
        });
      else
        peer.ydoc.transact(() =>
          bindWorkspaceRoots(peer.ydoc)
            .pageGroups.get(created)!
            .set('remote:temporary', 'value'),
        );
      peer.renamePage(original.id, 'Unrelated remote name');
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc, vector));
      vector = Y.encodeStateVector(doc.ydoc);
      if (kind === 'page')
        peer.getPage(created)!.sceneGraph.removeNode('transient-remote');
      else
        peer.ydoc.transact(() =>
          bindWorkspaceRoots(peer.ydoc)
            .pageGroups.get(created)!
            .delete('remote:temporary'),
        );
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc, vector));
    });
    expect(doc.getPage(created)).toBeUndefined();
    expect(
      doc.getPageGroups().find((group) => group.id === created),
    ).toBeUndefined();
    expect(doc.getPage(original.id)!.groupId).toBeNull();
    expect(doc.getPage(original.id)!.name).toBe('Unrelated remote name');
    await doc.undo.redoAsync();
    expect(doc.getPage(original.id)!.sceneGraph.getNode('history')?.name).toBe(
      'Saved',
    );
  },
);

it('preserves a remote child when its deletion was part of the rejected local action', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  let created = '';
  await revokeDuring(doc, async () => {
    created = doc.addPage('Required scaffold');
    const peer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: crypto.randomUUID() },
      Y.encodeStateAsUpdate(doc.ydoc),
    );
    docs.push(peer);
    const vector = Y.encodeStateVector(doc.ydoc);
    peer.getPage(created)!.sceneGraph.addNode({
      ...createTestNode('rect'),
      id: 'surviving-remote',
    });
    Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc, vector));
    doc.getPage(created)!.sceneGraph.removeNode('surviving-remote');
    // A peer may echo this local tombstone while adding an unrelated remote edit.
    // Its wire delete set does not prove a new remote deletion of this child.
    Y.applyUpdate(peer.ydoc, Y.encodeStateAsUpdate(doc.ydoc));
    peer.renamePage(
      doc.getPages().find((page) => page.id !== created)!.id,
      'Remote echo',
    );
    Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc));
  });
  expect(
    doc.getPage(created)?.sceneGraph.getNode('surviving-remote'),
  ).toBeDefined();
});

it('keeps surviving remote text after a later remote deletion splits its original item', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  let created = '';
  await revokeDuring(doc, async () => {
    created = doc.addPage('Required text scaffold');
    doc.ydoc.transact(
      () =>
        bindWorkspaceRoots(doc.ydoc)
          .pages.get(created)!
          .set('remote:text', new Y.Text()),
      doc,
    );
    const peer = await WorkspaceTesting.openFromUpdate(
      { workspaceId: crypto.randomUUID() },
      Y.encodeStateAsUpdate(doc.ydoc),
    );
    docs.push(peer);
    const text = bindWorkspaceRoots(peer.ydoc)
      .pages.get(created)!
      .get('remote:text');
    if (!(text instanceof Y.Text)) throw new Error('Missing text fixture');
    let vector = Y.encodeStateVector(doc.ydoc);
    text.insert(0, 'keep');
    Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc, vector));
    vector = Y.encodeStateVector(doc.ydoc);
    text.delete(0, 1);
    Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc, vector));
  });
  expect(
    bindWorkspaceRoots(doc.ydoc)
      .pages.get(created)
      ?.get('remote:text')
      ?.toString(),
  ).toBe('eep');
});

it.each(['page', 'group'] as const)(
  'removes rejected %s after remote R1, local L, remote R2 and remote deletion cancel scalar restoration',
  async (kind) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    docs.push(doc);
    const original = doc.getPages()[0]!;
    original.sceneGraph.addNode({
      ...createTestNode('rect'),
      id: 'history',
      name: 'Original',
    });
    doc.undo.clear();
    await doc.atomic('Saved history', () =>
      original.sceneGraph.updateNode('history', { name: 'Saved' }),
    );
    await doc.undo.undoAsync();
    let created = '';
    let sidecar = 'baseline';
    await revokeDuring(doc, async () => {
      created =
        kind === 'page'
          ? doc.addPage('Denied page')
          : doc.addPageGroup('Denied group', 'gray', [original.id]);
      sidecar = 'pending';
      doc.registerAtomicRollback(() => {
        sidecar = 'baseline';
      });
      const peer = await WorkspaceTesting.openFromUpdate(
        { workspaceId: crypto.randomUUID() },
        Y.encodeStateAsUpdate(doc.ydoc),
      );
      docs.push(peer);
      const registry = (owner: WorkspaceDoc) =>
        kind === 'page'
          ? bindWorkspaceRoots(owner.ydoc).pages
          : bindWorkspaceRoots(owner.ydoc).pageGroups;
      let vector = Y.encodeStateVector(doc.ydoc);
      peer.ydoc.transact(
        () => registry(peer).get(created)!.set(SYS_NAME, 'R1'),
        peer,
      );
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc, vector));
      doc.ydoc.transact(
        () => registry(doc).get(created)!.set(SYS_NAME, 'L'),
        doc,
      );
      Y.applyUpdate(peer.ydoc, Y.encodeStateAsUpdate(doc.ydoc));
      vector = Y.encodeStateVector(doc.ydoc);
      peer.ydoc.transact(
        () => registry(peer).get(created)!.set(SYS_NAME, 'R2'),
        peer,
      );
      peer.renamePage(original.id, 'Unrelated remote survives');
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc, vector));
      vector = Y.encodeStateVector(doc.ydoc);
      peer.ydoc.transact(
        () => registry(peer).get(created)!.delete(SYS_NAME),
        peer,
      );
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc, vector));
    });
    expect(doc.getPage(created)).toBeUndefined();
    expect(
      doc.getPageGroups().find((group) => group.id === created),
    ).toBeUndefined();
    expect(doc.getPage(original.id)!.groupId).toBeNull();
    expect(doc.getPage(original.id)!.name).toBe('Unrelated remote survives');
    expect(sidecar).toBe('baseline');
    expect(doc.undo.undoStackLength).toBe(0);
    await doc.undo.redoAsync();
    expect(doc.getPage(original.id)!.sceneGraph.getNode('history')?.name).toBe(
      'Saved',
    );
  },
);

it.each([
  ['page', 'restore-R1'],
  ['group', 'restore-R1'],
  ['page', 'keep-R2'],
  ['group', 'keep-R2'],
] as const)(
  'preserves %s scaffold for actual post-compensation %s while another remote key changes',
  async (kind, result) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: crypto.randomUUID(),
    });
    docs.push(doc);
    let created = '';
    await revokeDuring(doc, async () => {
      created =
        kind === 'page'
          ? doc.addPage('Local scaffold')
          : doc.addPageGroup('Local scaffold', 'gray', [doc.getPages()[0]!.id]);
      const registry = (owner: WorkspaceDoc) =>
        kind === 'page'
          ? bindWorkspaceRoots(owner.ydoc).pages
          : bindWorkspaceRoots(owner.ydoc).pageGroups;
      const peer = await WorkspaceTesting.openFromUpdate(
        { workspaceId: crypto.randomUUID() },
        Y.encodeStateAsUpdate(doc.ydoc),
      );
      docs.push(peer);
      let vector = Y.encodeStateVector(doc.ydoc);
      peer.ydoc.transact(
        () => registry(peer).get(created)!.set(SYS_NAME, 'R1'),
        peer,
      );
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc, vector));
      doc.ydoc.transact(
        () => registry(doc).get(created)!.set(SYS_NAME, 'L'),
        doc,
      );
      Y.applyUpdate(peer.ydoc, Y.encodeStateAsUpdate(doc.ydoc));
      vector = Y.encodeStateVector(doc.ydoc);
      peer.ydoc.transact(() => {
        if (result === 'keep-R2')
          registry(peer).get(created)!.set(SYS_NAME, 'R2');
        registry(peer).get(created)!.set('remote:other', 'Unrelated winner');
      }, peer);
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc, vector));
      vector = Y.encodeStateVector(doc.ydoc);
      peer.ydoc.transact(
        () => registry(peer).get(created)!.delete('remote:other'),
        peer,
      );
      Y.applyUpdate(doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc, vector));
    });
    const map = (
      kind === 'page'
        ? bindWorkspaceRoots(doc.ydoc).pages
        : bindWorkspaceRoots(doc.ydoc).pageGroups
    ).get(created);
    expect(map?.get(SYS_NAME)).toBe(result === 'restore-R1' ? 'R1' : 'R2');
    expect(map?.get('remote:other')).toBeUndefined();
  },
);
