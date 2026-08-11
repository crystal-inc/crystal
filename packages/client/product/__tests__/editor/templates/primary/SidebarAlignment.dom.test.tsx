import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import { Sidebar } from '@/features/editor/templates/primary/Sidebar';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import {
  LEFT_PANEL_CONTENT_INSET,
  TRAFFIC_LIGHT_INSET,
} from '@/shared/app-shell';

vi.mock('@/features/editor/templates/primary/PrimaryNavContext', () => ({
  usePrimaryNav: () => ({ view: 'file', setView: vi.fn() }),
}));

// The `Variables` row toggles the work space, which the editor layout owns.
// This suite renders the sidebar alone, so it stands the toggle in.
vi.mock('@/features/editor/templates/primary/WorkSpaceContext', () => ({
  useWorkSpace: () => ({ open: false, toggle: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

function renderSidebar() {
  return renderWithDoc(<Sidebar />, {
    setup: (doc) => {
      attachSceneGraph(doc.getPages()[0].sceneGraph);
    },
  });
}

/**
 * The alignment is arithmetic across four nested boxes, so it can drift from a
 * change to any one of them without anything looking obviously wrong. These
 * pin both ends of that sum.
 */
describe('editor sidebar leading alignment', () => {
  it('lands an item’s text on the traffic-light inset', async () => {
    await renderSidebar();

    const item = screen.getByRole('button', { name: 'New chat' });
    const menu = item.parentElement as HTMLElement;
    const content = item.closest('.m-1') as HTMLElement;

    expect(content).toBeTruthy();
    expect(content.style.paddingLeft).toBe(`${LEFT_PANEL_CONTENT_INSET}px`);
    expect(menu.classList.contains('px-1')).toBe(true);
    // The item's own padding belongs to its hover pill and sits outside the
    // text, so it counts toward where the text lands.
    expect(item.classList.contains('px-2')).toBe(true);

    expect(4 + LEFT_PANEL_CONTENT_INSET + 4 + 8).toBe(TRAFFIC_LIGHT_INSET);
  });

  it('adds the inset as padding, so the panel surface stays flush', async () => {
    await renderSidebar();

    const content = screen
      .getByRole('button', { name: 'New chat' })
      .closest('.m-1') as HTMLElement;

    expect(content.style.marginLeft).toBe('');
  });
});
