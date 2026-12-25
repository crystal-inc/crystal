import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useEditorChromeStore } from '@/features/editor/core/stores/editorChrome';
import { CanvasColumn } from '@/features/editor/templates/primary/CanvasColumn';
import { useAppShellRightOverlayPanelController } from '@/shared/app-shell';
import { renderWithDoc } from '../../../_test-utils';

vi.mock('@/features/editor/templates/primary/Inspector', () => ({
  InspectorContent: () => <div>Inspector content</div>,
}));

function Column({ inspecting }: { inspecting: boolean }) {
  const panel = useAppShellRightOverlayPanelController();
  return <CanvasColumn panel={panel} inspecting={inspecting} />;
}

const renderColumn = ({ inspecting }: { inspecting: boolean }) =>
  renderWithDoc(<Column inspecting={inspecting} />, {
    setup: (doc) =>
      act(() =>
        useActivePageStore
          .getState()
          .setActivePageId(doc.getUserPages()[0]!.id),
      ),
  });

const canvasCard = () => screen.queryByRole('region', { name: 'Canvas' });

afterEach(() => {
  cleanup();
  localStorage.clear();
  act(() => {
    useActivePageStore.setState({ activePageId: null });
    useEditorChromeStore
      .getState()
      .update({ headerOpen: true, canvasOptionsOpen: false });
  });
});

describe('CanvasColumn', () => {
  it('gives the canvas options up for the inspector', async () => {
    await renderColumn({ inspecting: true });
    expect(screen.getByText('Inspector content')).toBeTruthy();
    expect(canvasCard()).toBeNull();
    cleanup();

    await renderColumn({ inspecting: false });
    expect(screen.queryByText('Inspector content')).toBeNull();
    expect(canvasCard()).toBeTruthy();
  });

  it('edits the page’s canvas color and dismisses the picker first', async () => {
    const { doc, user } = await renderColumn({ inspecting: false });
    await user.click(screen.getByRole('button', { name: 'Canvas' }));
    await user.click(screen.getByRole('button', { name: /^Canvas color/ }));
    const hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.clear(hex);
    await user.type(hex, '#336699');
    await user.tab();
    const page = doc.getUserPages()[0]!;
    expect(doc.getPage(page.id)?.canvasBackground?.color).toBe('#336699');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Hex color' })).toBeNull();
    expect(canvasCard()).toBeTruthy();
  });
});
