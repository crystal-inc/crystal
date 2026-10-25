import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type {
  PagePreviewReader,
  PagePreviewRecord,
  WorkspaceCatalog,
} from '@repo/workspace';
import {
  WorkspaceCatalogContext,
  type WorkspaceCatalogContextValue,
} from '@/features/workspace-catalog';
import { EditorTabsProvider } from '@/features/editor/core/hooks/useEditorTabs';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { RouterProvider } from '@/navigation/RouterProvider';
import { SpacePicker } from '@/features/editor/ui/editor/components/SpacePicker';
import { renderWithDoc } from '../../../../_test-utils';

const WORKSPACE_ID = 'space-picker-previews';
const PAGE_B = 'page-b';
const PAGE_C = 'page-c';

function record(pageId: string, fingerprint: string): PagePreviewRecord {
  return {
    workspaceId: WORKSPACE_ID as PagePreviewRecord['workspaceId'],
    pageId,
    preset: 'page-card-v1',
    fingerprint,
    reference:
      `asset:${pageId}:${fingerprint}` as PagePreviewRecord['reference'],
    width: 720,
    height: 450,
    incomplete: false,
    renderedAt: 1,
  };
}

function fakeReader(initial: readonly PagePreviewRecord[]) {
  let records = initial;
  const listeners = new Set<(workspaceId: string) => void>();
  const reader: PagePreviewReader = {
    list: vi.fn(async () => records),
    readAsset: vi.fn(async () => ({
      bytes: new Uint8Array([0xff, 0xd8]),
      mimeType: 'image/jpeg' as const,
    })),
    subscribe: (listener) => {
      listeners.add(listener as (workspaceId: string) => void);
      return () => listeners.delete(listener as (workspaceId: string) => void);
    },
  };
  return {
    reader,
    replace(next: readonly PagePreviewRecord[]) {
      records = next;
      for (const listener of listeners) listener(WORKSPACE_ID);
    },
  };
}

function catalogValue(reader: PagePreviewReader): WorkspaceCatalogContextValue {
  return {
    catalog: { pagePreviews: reader } as unknown as WorkspaceCatalog,
  } as WorkspaceCatalogContextValue;
}

let urlCount = 0;
beforeEach(() => {
  urlCount = 0;
  URL.createObjectURL = vi.fn(() => `blob:preview-${++urlCount}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => cleanup());

async function renderPicker(reader: PagePreviewReader) {
  const result = await renderWithDoc(
    <WorkspaceCatalogContext
      value={{ status: 'ready', value: catalogValue(reader) }}
    >
      <RouterProvider>
        <EditorTabsProvider
          ownerId={crypto.randomUUID()}
          createBrowser={() => null}
          createCanvas={() => null}
        >
          <EditorSpaceProvider>
            <SpacePicker />
          </EditorSpaceProvider>
        </EditorTabsProvider>
      </RouterProvider>
    </WorkspaceCatalogContext>,
    {
      workspaceId: WORKSPACE_ID,
      setup: (doc) => {
        doc.addPage('Landing', { id: PAGE_B });
        doc.addPage('Blank', { id: PAGE_C });
        doc.getPage(PAGE_B)!.sceneGraph.addNode(
          createNode('rect', {
            transform: { x: 0, y: 0, width: 200, height: 120 },
          }),
        );
      },
    },
  );
  return result;
}

function card(name: string) {
  return screen.getByRole('button', { name: new RegExp(name) });
}

describe('SpacePicker page cards', () => {
  it('shows a stored page preview, and "Empty page" only for a page with nothing on it', async () => {
    const { reader } = fakeReader([record(PAGE_B, 'pf1:one')]);
    await renderPicker(reader);

    await waitFor(() =>
      expect(card('Landing').querySelector('img')?.getAttribute('src')).toBe(
        'blob:preview-1',
      ),
    );
    expect(within(card('Blank')).getByText('Empty page')).toBeTruthy();
    expect(within(card('Landing')).queryByText('Empty page')).toBeNull();
    // No sketch of the page's layout on any card.
    expect(document.querySelector('section svg rect')).toBeNull();
    expect(reader.list).toHaveBeenCalledWith(WORKSPACE_ID);
  });

  it('shows only the name on a page with content and no preview yet', async () => {
    const { reader } = fakeReader([]);
    await renderPicker(reader);
    await waitFor(() => expect(reader.list).toHaveBeenCalled());
    expect(card('Landing').querySelector('img')).toBeNull();
    expect(within(card('Landing')).queryByText('Empty page')).toBeNull();
    expect(card('Landing').querySelector('svg')).toBeNull();
  });

  it('re-reads the records when the catalog reports this file changed', async () => {
    const fake = fakeReader([]);
    await renderPicker(fake.reader);
    await waitFor(() => expect(fake.reader.list).toHaveBeenCalledTimes(1));
    expect(card('Landing').querySelector('img')).toBeNull();

    fake.replace([record(PAGE_B, 'pf1:two')]);

    await waitFor(() =>
      expect(card('Landing').querySelector('img')?.getAttribute('src')).toBe(
        'blob:preview-1',
      ),
    );
    expect(fake.reader.list).toHaveBeenCalledTimes(2);
  });
});
