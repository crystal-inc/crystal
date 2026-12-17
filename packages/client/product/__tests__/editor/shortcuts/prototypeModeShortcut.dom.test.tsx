import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { renderWithDoc } from '../../_test-utils';
import { useInspectorContent } from '@/features/editor/core/hooks/useInspectorContent';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { usePropertiesPanelModeStore } from '@/features/editor/core/stores/propertiesPanelMode';
import { useToolStore } from '@/features/editor/core/stores/tools';
import {
  PROTOTYPE_MODE_SHORTCUT,
  SHORTCUTS,
} from '@/features/editor/core/constants';

function ShortcutHost() {
  useToolShortcuts();
  return <output>{useInspectorContent()}</output>;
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
