import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { EDITOR_STORAGE_KEYS } from '@/features/editor/core/storage/editorStorage';
import { EditorPanelProvider } from '@/features/editor/templates/primary/EditorPanelProvider';
import { Panel } from '@/shared/panel';

describe('EditorPanelProvider', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('reads panel width through the editor-namespaced storage adapter', () => {
    localStorage.setItem(`editor:${EDITOR_STORAGE_KEYS.sidebarWidth}`, '420');

    render(
      <EditorPanelProvider
        side='left'
        defaultWidth={240}
        widthKey={EDITOR_STORAGE_KEYS.sidebarWidth}
      >
        <Panel.Docked>Sidebar</Panel.Docked>
      </EditorPanelProvider>,
    );

    expect(screen.getByRole('complementary').style.width).toBe('420px');
  });
});
