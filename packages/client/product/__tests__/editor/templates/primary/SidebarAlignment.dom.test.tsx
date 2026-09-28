import { useState } from 'react';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { Sidebar } from '@/features/editor/templates/primary/Sidebar';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { LEFT_PANEL_CONTENT_INSET } from '@/shared/app-shell';
import {
  WorkSpaceContext,
  useWorkSpaceValue,
} from '@/features/editor/templates/primary/WorkSpaceContext';

vi.mock('@/features/editor/templates/primary/PrimaryNavContext', () => ({
  usePrimaryNav: () => ({ view: 'file', setView: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

function SidebarHarness() {
  const [open, setOpen] = useState(false);
  const value = useWorkSpaceValue({
    open,
    toggle: () => setOpen((current) => !current),
    availableModels: [
      {
        id: 'claude-sonnet',
        displayName: 'Claude Sonnet',
        executionLocation: 'crystal' as const,
        availability: 'available' as const,
      },
    ],
  });

  return (
    <WorkSpaceContext value={value}>
      <Sidebar />
    </WorkSpaceContext>
  );
}

function renderSidebar() {
  return renderWithDoc(<SidebarHarness />, {
    setup: (doc) => {
      attachSceneGraph(doc.getPages()[0].sceneGraph);
    },
  });
}

describe('editor sidebar leading alignment', () => {
  it('applies the traffic-light inset to the panel content', async () => {
    await renderSidebar();

    const item = screen.getByRole('button', { name: 'New task' });
    const content = item.closest('.m-1') as HTMLElement;

    expect(content).toBeTruthy();
    expect(content.style.paddingLeft).toBe(`${LEFT_PANEL_CONTENT_INSET}px`);
  });

  it('adds the inset as padding, so the panel surface stays flush', async () => {
    await renderSidebar();

    const content = screen
      .getByRole('button', { name: 'New task' })
      .closest('.m-1') as HTMLElement;

    expect(content.style.marginLeft).toBe('');
  });
});
