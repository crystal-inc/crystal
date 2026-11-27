import { describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '../../src/testing';
import type { WorkspaceDoc } from '../../src/design-document/WorkspaceDoc';
import {
  isInternalPage,
  LIBRARY_PAGE_NAME,
  parsePageRole,
} from '../../src/design-document/pageRole';

const backends: Array<[string, (id: string) => Promise<WorkspaceDoc>]> = [
  ['yjs', (workspaceId) => WorkspaceTesting.open({ workspaceId })],
  ['compact', (workspaceId) => WorkspaceTesting.openCompact({ workspaceId })],
];

describe.each(backends)('page role (%s)', (backend, open) => {
  it('is absent on an ordinary page, which is a user page', async () => {
    const doc = await open(`role-plain-${backend}`);
    const page = doc.getPages()[0]!;
    expect(page.role).toBe(null);
    expect(doc.getUserPages().map((p) => p.id)).toEqual([page.id]);
    await doc.destroy();
  });

  it('keeps a library page out of the user pages but in the document', async () => {
    const doc = await open(`role-library-${backend}`);
    const id = await doc.atomic('Add library', () =>
      doc.addPage('Lib', { role: 'library' }),
    );
    expect(doc.getPage(id)!.role).toBe('library');
    expect(doc.getPages().some((p) => p.id === id)).toBe(true);
    expect(doc.getUserPages().some((p) => p.id === id)).toBe(false);
    await doc.destroy();
  });

  it('ensures exactly one library page', async () => {
    const doc = await open(`role-ensure-${backend}`);
    const first = await doc.atomic('Library', () => doc.ensureLibraryPage());
    const second = await doc.atomic('Library', () => doc.ensureLibraryPage());
    expect(second).toBe(first);
    const libraries = doc.getPages().filter((p) => p.role === 'library');
    expect(libraries.map((p) => p.name)).toEqual([LIBRARY_PAGE_NAME]);
    expect(doc.getLibraryPage()?.id).toBe(first);
    await doc.destroy();
  });

  it('copies the role with a duplicated page and keeps the original as the library', async () => {
    const doc = await open(`role-dup-${backend}`);
    const id = await doc.atomic('Library', () => doc.ensureLibraryPage());
    const copy = await doc.atomic('Duplicate page', () => doc.duplicatePage(id));
    expect(doc.getPage(copy)!.role).toBe('library');
    expect(doc.getLibraryPage()?.id).toBe(id);
    await doc.destroy();
  });

  it('keeps a library page out of the user page strip, grouped or not', async () => {
    const doc = await open(`role-strip-${backend}`);
    const id = await doc.atomic('Library', () => doc.ensureLibraryPage());
    const userId = doc.getUserPages()[0]!.id;
    const stripIds = () =>
      doc
        .getUserPageStripEntries()
        .flatMap((entry) =>
          entry.kind === 'page' ? [entry.page.id] : entry.pages.map((p) => p.id),
        );
    expect(stripIds()).toEqual([userId]);
    await doc.atomic('Group', () => doc.addPageGroup('G', 'blue', [userId, id]));
    expect(stripIds()).toEqual([userId]);
    expect(doc.getUserPages().map((p) => p.id)).toEqual([userId]);
    await doc.destroy();
  });

  it('shows a library page as a user page once no other page is left', async () => {
    const doc = await open(`role-only-${backend}`);
    const id = await doc.atomic('Library', () => doc.ensureLibraryPage());
    const userId = doc.getUserPages()[0]!.id;
    await doc.atomic('Delete page', () => doc.removePage(userId));
    expect(doc.getUserPages().map((p) => p.id)).toEqual([id]);
    await doc.destroy();
  });

  it('goes away with the action that added it', async () => {
    const doc = await open(`role-undo-${backend}`);
    const id = await doc.atomic('Library', () => doc.ensureLibraryPage());
    doc.undo.undo();
    expect(doc.getPage(id)).toBeUndefined();
    expect(doc.getLibraryPage()).toBeUndefined();
    doc.undo.redo();
    expect(doc.getPage(id)?.role).toBe('library');
    await doc.destroy();
  });
});

describe('page role reading', () => {
  it('reads only the library role and treats anything else as an ordinary page', () => {
    expect(parsePageRole('library')).toBe('library');
    expect(parsePageRole('other')).toBe(null);
    expect(parsePageRole(undefined)).toBe(null);
  });

  it('treats the legacy samples page as internal', () => {
    expect(isInternalPage({ role: null, name: '__samples__' })).toBe(true);
    expect(isInternalPage({ role: 'library', name: 'x' })).toBe(true);
    expect(isInternalPage({ role: null, name: 'Page 1' })).toBe(false);
  });
});
