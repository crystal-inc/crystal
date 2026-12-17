import { afterEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { usePropertiesPanelModeStore } from '@/features/editor/core/stores/propertiesPanelMode';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { PrototypeModeChip } from '@/features/editor/ui/editor/canvas/PrototypeModeChip';

let teardown: (() => Promise<void>) | null = null;
afterEach(async () => {
  act(() => {
    usePropertiesPanelModeStore.setState({ mode: 'design' });
    useToolStore.getState().setPresenting(false);
  });
  await teardown?.();
  teardown = null;
});

async function renderChip() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `prototype-chip-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const owned = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'chip-view',
      paneId: 'main',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  const state = owned.session.binding.state;
  state.viewportSize.getState().setSize(1000, 700);
  const visible = { x: 240, y: 60, width: 600, height: 600 };
  state.viewportSize.getState().setVisible(visible, visible);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>
      <CanvasSessionProvider value={owned.session}>
        {children}
      </CanvasSessionProvider>
    </WorkspaceDocProvider>
  );
  const view = render(<PrototypeModeChip />, { wrapper });
  teardown = async () => {
    view.unmount();
    owned.close();
    await doc.destroy();
  };
}

describe('PrototypeModeChip', () => {
  it('shows only in Prototype mode, in the corner of the visible canvas', async () => {
    await renderChip();
    expect(screen.queryByRole('group', { name: 'Prototype mode' })).toBeNull();
    act(() => usePropertiesPanelModeStore.setState({ mode: 'prototype' }));
    const chip = screen.getByRole('group', { name: 'Prototype mode' });
    expect(chip.style.left).toBe('252px');
    expect(chip.style.top).toBe('72px');
  });

  it('is hidden while the canvas is played', async () => {
    await renderChip();
    act(() => {
      usePropertiesPanelModeStore.setState({ mode: 'prototype' });
      useToolStore.getState().setPresenting(true);
    });
    expect(screen.queryByRole('group', { name: 'Prototype mode' })).toBeNull();
  });

  it('leaves the mode from its close button', async () => {
    await renderChip();
    act(() => usePropertiesPanelModeStore.setState({ mode: 'prototype' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Exit prototype mode' }),
    );
    expect(usePropertiesPanelModeStore.getState().mode).toBe('design');
    expect(screen.queryByRole('group', { name: 'Prototype mode' })).toBeNull();
  });
});
