import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { installBrowserHost } from '../../_browserHostFixture';
import { renderWithDoc } from '../../_test-utils';
import { useInspectorContent } from '@/features/editor/core/hooks/useInspectorContent';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { usePropertiesPanelModeStore } from '@/features/editor/core/stores/propertiesPanelMode';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { usePrototypePlayShortcut } from '@/features/editor/core/hooks/usePrototypePlayShortcut';
import * as playback from '@/features/editor/core/prototype/prototypePlayback';
import { createMainCanvasSession } from '@/features/editor/core/workspace/canvasSession';
import {
  EditorSpaceProvider,
  useEditorSpace,
} from '@/features/editor/core/workspace/EditorSpaceContext';
import {
  PROTOTYPE_MODE_SHORTCUT,
  SHORTCUTS,
} from '@/features/editor/core/constants';

function ShortcutHost() {
  useToolShortcuts();
  return <output>{useInspectorContent()}</output>;
}

function CoveredCanvas({
  onReady,
}: {
  onReady(editor: ReturnType<typeof useEditorSpace>): void;
}) {
  const editor = useEditorSpace();
  useMountEffect(() => onReady(editor));
  usePrototypePlayShortcut();
  return <ShortcutHost />;
}

const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  cleanup();
  usePropertiesPanelModeStore.setState({ mode: 'design' });
  useToolStore.getState().setPresenting(false);
  for (const doc of documents.splice(0)) await doc.destroy();
});

async function renderShortcuts() {
  const rendered = await renderWithDoc(<ShortcutHost />);
  documents.push(rendered.doc);
  return rendered;
}

describe('Prototype mode shortcut', () => {
  it('Shift+E enters and leaves the mode without touching the tool', async () => {
    const { user } = await renderShortcuts();
    const tool = useToolStore.getState().activeTool;
    await user.keyboard('{Shift>}e{/Shift}');
    expect(usePropertiesPanelModeStore.getState().mode).toBe('prototype');
    // With nothing selected the panel stays open on the page's flows.
    expect(screen.getByRole('status').textContent).toBe('prototype-page');
    expect(useToolStore.getState().activeTool).toBe(tool);
    await user.keyboard('{Shift>}e{/Shift}');
    expect(usePropertiesPanelModeStore.getState().mode).toBe('design');
    expect(screen.getByRole('status').textContent).toBe('default');
  });

  it('does nothing while the canvas is played', async () => {
    const { user } = await renderShortcuts();
    useToolStore.getState().setPresenting(true);
    await user.keyboard('{Shift>}e{/Shift}');
    expect(usePropertiesPanelModeStore.getState().mode).toBe('design');
  });

  it('leaves the canvas alone while a browser tab covers it', async () => {
    const host = installBrowserHost();
    const play = vi.spyOn(playback, 'playPrototype').mockReturnValue(false);
    let editor: ReturnType<typeof useEditorSpace> = null;
    const { doc, user } = await renderWithDoc(
      <EditorSpaceProvider>
        <CoveredCanvas
          onReady={(value) => {
            editor = value;
          }}
        />
      </EditorSpaceProvider>,
    );
    documents.push(doc);
    const canvas = new AbortController();
    const session = createMainCanvasSession(doc, canvas.signal);
    act(() => void editor!.space.register(session.content));
    const press = () =>
      user.keyboard('{Shift>}e{/Shift}{Control>}{Enter}{/Control}');
    await press();
    expect(usePropertiesPanelModeStore.getState().mode).toBe('prototype');
    expect(play).toHaveBeenCalledOnce();

    act(() => void editor!.browserTabs.open());
    await press();
    expect(usePropertiesPanelModeStore.getState().mode).toBe('prototype');
    expect(play).toHaveBeenCalledOnce();
    canvas.abort();
    play.mockRestore();
    host.restore();
  });

  it('collides with no tool or action shortcut', () => {
    const same = SHORTCUTS.filter(
      (shortcut) =>
        shortcut.key === PROTOTYPE_MODE_SHORTCUT.key &&
        [...(shortcut.modifiers ?? [])].sort().join() ===
          [...(PROTOTYPE_MODE_SHORTCUT.modifiers ?? [])].sort().join(),
    );
    expect(same).toEqual([]);
  });
});
