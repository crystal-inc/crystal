import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditorDocumentObserver } from '../../../src/features/design-agent/composition/editorDocumentObserver';
import { useActivePageStore } from '../../../src/features/editor/core/stores/activePage';

afterEach(() => useActivePageStore.getState().setActivePageId(null));
describe('AI document page observation', () => {
  it('tracks the user-selected page and publishes page switches', () => {
    const observer = createEditorDocumentObserver();
    const scope = { workspaceId: 'workspace-1', documentId: 'document-1' };
    const changed = vi.fn();
    const unsubscribe = observer.subscribe(scope, changed);
    useActivePageStore.getState().setActivePageId('page-first');
    expect(observer.getSnapshot(scope).logicalPageId).toBe('page-first');
    useActivePageStore.getState().setActivePageId('page-second');
    expect(observer.getSnapshot(scope).logicalPageId).toBe('page-second');
    expect(changed).toHaveBeenCalledTimes(2);
    unsubscribe();
  });
});
