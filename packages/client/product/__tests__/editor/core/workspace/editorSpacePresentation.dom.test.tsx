import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { expect, it, vi } from 'vitest';
import {
  EditorTabsProvider,
  useEditorTabsOwner,
} from '@/features/editor/core/hooks/useEditorTabs';
import {
  EditorSpaceProvider,
  useEditorSpace,
} from '@/features/editor/core/workspace/EditorSpaceContext';

vi.mock('@/platform', () => ({ getClientHost: () => ({}) }));

it('shows a Code presentation after the workspace becomes available', () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  let editor!: NonNullable<ReturnType<typeof useEditorSpace>>;
  let tabs!: ReturnType<typeof useEditorTabsOwner>;
  function Probe() {
    const currentEditor = useEditorSpace()!;
    const currentTabs = useEditorTabsOwner();
    return (
      <output
        data-presented={!!currentEditor.presentation}
        ref={() => {
          editor = currentEditor;
          tabs = currentTabs;
        }}
      />
    );
  }
  try {
    flushSync(() =>
      root.render(
        <EditorTabsProvider
          ownerId={crypto.randomUUID()}
          createBrowser={() => null}
          createCanvas={() => null}
        >
          <EditorSpaceProvider><Probe /></EditorSpaceProvider>
        </EditorTabsProvider>,
      ),
    );
    flushSync(() => editor.present(null));
    expect(
      container.querySelector('output')?.getAttribute('data-presented'),
    ).toBe('true');
    flushSync(() =>
      tabs.controller.open(
        { kind: 'canvas', workspaceId: 'workspace', pageId: 'page' },
        'Page',
      ),
    );
    expect(
      container.querySelector('output')?.getAttribute('data-presented'),
    ).toBe('false');
    flushSync(() => editor.present(null));
    expect(
      container.querySelector('output')?.getAttribute('data-presented'),
    ).toBe('true');
  } finally {
    flushSync(() => root.unmount());
    container.remove();
  }
});
