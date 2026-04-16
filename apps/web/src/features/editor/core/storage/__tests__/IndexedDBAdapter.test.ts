import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { IndexedDBAdapter } from '../IndexedDBAdapter';
import type { SerializedWorkspace, SerializedPage } from '@repo/engine/workspace';

function makeWorkspace(overrides: Partial<SerializedWorkspace> = {}): SerializedWorkspace {
  return {
    id: 'ws-1',
    name: 'Test Workspace',
    createdAt: 1000,
    updatedAt: 2000,
    activePageId: 'pg-1',
    pageIds: ['pg-1'],
    settings: { canvasBackground: { pattern: 'dots', color: '#eaeaea' } },
    ...overrides,
  };
}

function makePage(overrides: Partial<SerializedPage> = {}): SerializedPage {
  return {
    id: 'pg-1',
    workspaceId: 'ws-1',
    name: 'Page 1',
    scene: { formatVersion: 1, nodes: {}, rootIds: [] },
    viewport: { x: 0, y: 0, scale: 1 },
    ...overrides,
  };
}

describe('IndexedDBAdapter', () => {
  let adapter: IndexedDBAdapter;

  beforeEach(() => {
    adapter = new IndexedDBAdapter(`test-db-${Math.random()}`);
  });

  it('saves and loads a workspace', async () => {
    const ws = makeWorkspace();
    await adapter.saveWorkspace(ws);

    const loaded = await adapter.loadWorkspace('ws-1');
    expect(loaded).toEqual(ws);
  });

  it('returns null for non-existent workspace', async () => {
    const loaded = await adapter.loadWorkspace('nonexistent');
    expect(loaded).toBeNull();
  });

  it('lists workspaces with metadata', async () => {
    await adapter.saveWorkspace(makeWorkspace({ id: 'ws-1', name: 'First' }));
    await adapter.savePage(makePage({ id: 'pg-1', workspaceId: 'ws-1' }));
    await adapter.saveWorkspace(makeWorkspace({ id: 'ws-2', name: 'Second', pageIds: ['pg-2', 'pg-3'] }));
    await adapter.savePage(makePage({ id: 'pg-2', workspaceId: 'ws-2' }));
    await adapter.savePage(makePage({ id: 'pg-3', workspaceId: 'ws-2' }));

    const list = await adapter.listWorkspaces();
    expect(list).toHaveLength(2);

    const first = list.find((m) => m.id === 'ws-1')!;
    expect(first.name).toBe('First');
    expect(first.pageCount).toBe(1);

    const second = list.find((m) => m.id === 'ws-2')!;
    expect(second.name).toBe('Second');
    expect(second.pageCount).toBe(2);
  });

  it('deletes workspace and its pages', async () => {
    await adapter.saveWorkspace(makeWorkspace());
    await adapter.savePage(makePage());

    await adapter.deleteWorkspace('ws-1');

    expect(await adapter.loadWorkspace('ws-1')).toBeNull();
    expect(await adapter.loadPage('pg-1')).toBeNull();
  });

  it('saves and loads a page', async () => {
    const page = makePage();
    await adapter.savePage(page);

    const loaded = await adapter.loadPage('pg-1');
    expect(loaded).toEqual(page);
  });

  it('returns null for non-existent page', async () => {
    const loaded = await adapter.loadPage('nonexistent');
    expect(loaded).toBeNull();
  });
});
