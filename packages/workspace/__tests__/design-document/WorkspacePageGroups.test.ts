import { describe, expect, it } from 'vitest';
import type { WorkspaceDoc } from '../../src';
import { WorkspaceTesting } from '../../src/testing';

/** Every workspace starts with Page 1; return its id so tests include it. */
async function openDoc() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `test-${crypto.randomUUID()}`,
  });
  const seeded = doc.getPages()[0]!;
  return { doc, seededId: seeded.id };
}

function stripNames(doc: WorkspaceDoc): string[] {
  return doc
    .getPageStripEntries()
    .map((entry) =>
      entry.kind === 'page' ? entry.page.name : `[${entry.group.name}]`,
    );
}

describe('page group CRUD', () => {
  it('places a group in the current strip, preserves member order and publishes its rename', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w-known' });
    try {
      expect(doc.id).toBe('w-known');
      expect(doc.getPageGroups()).toEqual([]);
      expect(doc.getPages().every((page) => page.groupId === null)).toBe(true);
      const seededId = doc.getPages()[0]!.id;
      const a = doc.addPage('A');
      const z = doc.addPage('Z');
      const b = doc.addPage('B');

      const groupId = doc.addPageGroup('Design', 'blue', [b, a]);

      expect(doc.getPageGroups()).toEqual([
        {
          id: groupId,
          name: 'Design',
          color: 'blue',
          index: expect.any(String),
        },
      ]);
      expect(
        doc
          .getPages()
          .filter((page) => page.groupId === groupId)
          .map((page) => page.id),
      ).toEqual([a, b]);
      expect(doc.getPage(seededId)?.groupId).toBeNull();
      expect(
        doc
          .getPageStripEntries()
          .map((entry) =>
            entry.kind === 'page' ? entry.page.id : entry.group.id,
          ),
      ).toEqual([seededId, groupId, z]);

      let calls = 0;
      const stop = doc.subscribePages(() => {
        calls += 1;
      });
      try {
        doc.renamePageGroup(groupId, 'Marketing');
        expect(calls).toBe(1);
      } finally {
        stop();
      }
      doc.setPageGroupColor(groupId, 'green');
      expect(doc.getPageGroups()[0]).toMatchObject({
        name: 'Marketing',
        color: 'green',
      });
    } finally {
      await doc.destroy();
    }
  });

  it('removes source groups emptied while regrouping pages', async () => {
    const { doc } = await openDoc();
    try {
      const a = doc.addPage('A');
      const oldGroupId = doc.addPageGroup('Old', 'blue', [a]);

      const newGroupId = doc.addPageGroup('New', 'green', [a]);

      expect(doc.getPageGroups().map((group) => group.id)).toEqual([
        newGroupId,
      ]);
      expect(doc.getPageGroups().some((group) => group.id === oldGroupId)).toBe(
        false,
      );
    } finally {
      await doc.destroy();
    }
  });
});

describe('page group membership', () => {
  it('moves a loose page into a group before a named member', async () => {
    const { doc } = await openDoc();
    try {
      const a = doc.addPage('A');
      const b = doc.addPage('B');
      const loose = doc.addPage('C');
      const groupId = doc.addPageGroup('Design', 'blue', [a, b]);

      doc.movePagesToGroup([loose], groupId, { before: b });

      const groupEntry = doc
        .getPageStripEntries()
        .find((entry) => entry.kind === 'group');
      if (groupEntry?.kind !== 'group')
        throw new Error('expected a group entry');
      expect(groupEntry.pages.map((page) => page.name)).toEqual([
        'A',
        'C',
        'B',
      ]);
    } finally {
      await doc.destroy();
    }
  });

  it('moves a page out to the root and removes the group once empty', async () => {
    const { doc } = await openDoc();
    try {
      const only = doc.addPage('A');
      doc.addPageGroup('Design', 'blue', [only]);

      doc.movePagesToGroup([only], null, null);

      expect(doc.getPageGroups()).toEqual([]);
      expect(doc.getPage(only)?.groupId).toBeNull();
    } finally {
      await doc.destroy();
    }
  });

  it('removes a group when its last page is deleted', async () => {
    const { doc } = await openDoc();
    try {
      const only = doc.addPage('A');
      doc.addPageGroup('Design', 'blue', [only]);

      doc.removePage(only);

      expect(doc.getPageGroups()).toEqual([]);
    } finally {
      await doc.destroy();
    }
  });

  it('removes several pages and their emptied group atomically', async () => {
    const { doc } = await openDoc();
    try {
      const a = doc.addPage('A');
      const b = doc.addPage('B');
      doc.addPageGroup('Design', 'blue', [a, b]);

      doc.removePages([a, b]);

      expect(doc.getPages().map((page) => page.name)).toEqual(['Page 1']);
      expect(doc.getPageGroups()).toEqual([]);
    } finally {
      await doc.destroy();
    }
  });

  it('appends a root page after the group and ungroups its members in place', async () => {
    const { doc } = await openDoc();
    try {
      const a = doc.addPage('A');
      const b = doc.addPage('B');
      const groupId = doc.addPageGroup('Design', 'blue', [a, b]);
      doc.addPage('Z');
      expect(stripNames(doc)).toEqual(['Page 1', '[Design]', 'Z']);

      doc.ungroupPageGroup(groupId);

      expect(doc.getPageGroups()).toEqual([]);
      expect(stripNames(doc)).toEqual(['Page 1', 'A', 'B', 'Z']);
    } finally {
      await doc.destroy();
    }
  });

  it('moves a group across the root in both the strip and the page reader', async () => {
    const { doc, seededId } = await openDoc();
    try {
      const groupId = doc.addPageGroup('Design', 'blue', [doc.addPage('A')]);

      doc.movePageGroup(groupId, { before: seededId });

      expect(stripNames(doc)).toEqual(['[Design]', 'Page 1']);
      expect(doc.getPages().map((page) => page.name)).toEqual(['A', 'Page 1']);
    } finally {
      await doc.destroy();
    }
  });

  it('duplicates a grouped page into the same group immediately after its source', async () => {
    const { doc } = await openDoc();
    try {
      const a = doc.addPage('A');
      const b = doc.addPage('B');
      const groupId = doc.addPageGroup('Design', 'blue', [a, b]);

      const copyId = doc.duplicatePage(a);

      expect(doc.getPage(copyId)?.groupId).toBe(groupId);
      const groupEntry = doc
        .getPageStripEntries()
        .find((entry) => entry.kind === 'group');
      if (groupEntry?.kind !== 'group')
        throw new Error('expected a group entry');
      expect(groupEntry.pages.map((page) => page.id)).toEqual([a, copyId, b]);
    } finally {
      await doc.destroy();
    }
  });

  it('reorders pages only within the first resolved parent space', async () => {
    const { doc } = await openDoc();
    try {
      const root = doc.addPage('Root');
      const member = doc.addPage('Member');
      doc.addPageGroup('Design', 'blue', [member]);
      const memberIndex = doc.getPage(member)!.index;

      doc.reorderPages([root, member]);

      expect(doc.getPage(member)!.index).toBe(memberIndex);
    } finally {
      await doc.destroy();
    }
  });
});
