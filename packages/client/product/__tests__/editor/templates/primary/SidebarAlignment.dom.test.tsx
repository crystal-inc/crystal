import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProductData } from '../../../_test-utils';
import { createTestNode } from '@repo/engine/testing';
import { WorkSpaceHarness } from './_workSpaceHarness';
import { Sidebar } from '@/features/editor/templates/primary/Sidebar';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { LEFT_PANEL_CONTENT_INSET } from '@/shared/app-shell';
import { useState } from 'react';
import { PrimaryNavContext } from '@/features/editor/templates/primary/PrimaryNavContext';
import {
  sidebarTabId,
  type SidebarView,
} from '@/features/editor/templates/primary/sidebarViews';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

function SidebarHarness() {
  const [view, setView] = useState<SidebarView>('file');
  return (
    <PrimaryNavContext value={{ view, setView }}>
      <button onClick={() => setView('plugins')}>Select Plugins view</button>
      <button onClick={() => setView('file')}>Select File view</button>
      <WorkSpaceHarness>
        <Sidebar />
      </WorkSpaceHarness>
    </PrimaryNavContext>
  );
}

function renderSidebar() {
  return renderWithProductData(<SidebarHarness />, {
    routed: true,
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      attachSceneGraph(page.sceneGraph);
      page.sceneGraph.addNode({ ...createTestNode('rect'), name: 'Rectangle' });
    },
  });
}

describe('editor sidebar leading alignment', () => {
  // This covers the registered Sidebar consumer. The maintained host journey
  // separately proves that the real PrimaryLayout mounts it after chip selection.
  it('mounts the existing Plugins controls and returns to the default File view', async () => {
    await renderSidebar();
    expect(screen.getByRole('button', { name: 'Layers' })).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Install local plugin' }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: 'Select Plugins view' }),
    );
    expect(
      screen.getByRole('button', { name: 'Install local plugin' }),
    ).toBeTruthy();
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(
      sidebarTabId('plugins'),
    );
    expect(screen.queryByRole('button', { name: 'Layers' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Select File view' }));
    expect(screen.getByRole('button', { name: 'Layers' })).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: 'Install local plugin' }),
    ).toBeNull();
  });
  it('applies the traffic-light inset to the panel content', async () => {
    await renderSidebar();

    const item = screen.getByRole('button', { name: 'Layers' });
    const content = item.closest('.m-1') as HTMLElement;

    expect(content).toBeTruthy();
    expect(content.style.paddingLeft).toBe(`${LEFT_PANEL_CONTENT_INSET}px`);
  });

  it('adds the inset as padding, so the panel surface stays flush', async () => {
    await renderSidebar();

    const content = screen
      .getByRole('button', { name: 'Layers' })
      .closest('.m-1') as HTMLElement;

    expect(content.style.marginLeft).toBe('');
  });
});
