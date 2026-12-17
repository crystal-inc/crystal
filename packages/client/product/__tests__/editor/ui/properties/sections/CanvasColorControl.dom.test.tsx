import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { CanvasColorControl } from '@/features/editor/ui/values/color/CanvasColorControl';
import {
  DEFAULT_CANVAS_PREFERENCES,
  useCanvasPreferencesStore,
} from '@/features/editor/core/stores/canvasPreferences';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useAppThemeStore } from '@/shared/stores/theme';
import type { WorkspaceDoc } from '@repo/workspace';

beforeEach(() => {
  const { preference, setPreference } = useAppThemeStore.getState();
  setPreference('light');
  return () => setPreference(preference);
});

afterEach(() => {
  cleanup();
  useCanvasPreferencesStore.setState(DEFAULT_CANVAS_PREFERENCES);
  useActivePageStore.setState({ activePageId: null });
});

/** The section edits the ACTIVE page, so one has to be active. */
async function renderOnFirstPage() {
  const result = await renderWithDoc(<CanvasColorControl />);
  act(() =>
    useActivePageStore.setState({
      activePageId: result.doc.getPages()[0]!.id,
    }),
  );
  return result;
}

const pageBackground = (doc: WorkspaceDoc, index = 0) =>
  doc.getPages()[index]!.canvasBackground;

describe('CanvasColorControl', () => {
  it('keeps the colours chosen on one page independent across themes', async () => {
    const { user, doc } = await renderOnFirstPage();
    const page = doc.getPages()[0]!;
    const switchTheme = () =>
      act(() => useAppThemeStore.getState().toggleTheme());
    const swatch = () => screen.getByRole('button', { name: /^Canvas color/ });
    const choose = async (color: string) => {
      await user.click(swatch());
      const hex = screen.getByRole('textbox', { name: 'Hex color' });
      await user.clear(hex);
      await user.type(hex, color);
      await user.tab();
      await user.keyboard('{Escape}');
    };

    expect(swatch().textContent).toContain('#F8F8F8');
    await choose('#abcdef');
    await waitFor(() => expect(page.canvasBackground?.color).toBe('#abcdef'));
    switchTheme();
    expect(swatch().textContent).toContain('#242424');
    expect(page.darkCanvasColor).toBeNull();
    await choose('#132835');
    await waitFor(() => expect(page.darkCanvasColor).toBe('#132835'));
    const undoLength = doc.undo.undoStackLength;
    switchTheme();
    expect(swatch().textContent).toContain('#ABCDEF');
    switchTheme();
    expect(swatch().textContent).toContain('#132835');
    expect(doc.undo.undoStackLength).toBe(undoLength);
  });

  it("commits a typed canvas color to the active page, not the reader's default", async () => {
    const { user, doc } = await renderOnFirstPage();

    await user.click(screen.getByRole('button', { name: /^Canvas color/ }));
    const hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.clear(hex);
    await user.type(hex, '#336699');
    await user.tab();

    await waitFor(() => expect(pageBackground(doc)?.color).toBe('#336699'));
    expect(useCanvasPreferencesStore.getState().background).toEqual(
      DEFAULT_CANVAS_PREFERENCES.background,
    );
    expect(doc.undo.peekUndoLabel()).toBe('Canvas background');
  });

  it('keeps each page its own background', async () => {
    const { user, doc } = await renderWithDoc(<CanvasColorControl />, {
      setup: (workspace) => void workspace.addPage('Second'),
    });
    act(() =>
      useActivePageStore.setState({ activePageId: doc.getPages()[1]!.id }),
    );
    await user.click(screen.getByRole('button', { name: /^Canvas color/ }));
    const hex = screen.getByRole('textbox', { name: 'Hex color' });
    await user.clear(hex);
    await user.type(hex, '#336699');
    await user.tab();

    await waitFor(() => expect(pageBackground(doc, 1)?.color).toBe('#336699'));
    expect(pageBackground(doc, 0)).toBe(null);
  });

  it('commits a canvas color drag to the page when the pointer is released', async () => {
    const { user, doc } = await renderOnFirstPage();

    await user.click(screen.getByRole('button', { name: /^Canvas color/ }));
    const area = screen.getByRole('application', {
      name: 'Color saturation and brightness',
    });
    area.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 240, height: 140 }) as DOMRect;
    area.setPointerCapture = () => undefined;
    area.hasPointerCapture = () => true;
    area.releasePointerCapture = () => undefined;

    fireEvent.pointerDown(area, { pointerId: 1, clientX: 120, clientY: 70 });
    fireEvent.pointerUp(area, { pointerId: 1, clientX: 120, clientY: 70 });

    await waitFor(() =>
      expect(pageBackground(doc)?.color).toBeTypeOf('string'),
    );
    expect(pageBackground(doc)?.color).not.toBe(
      DEFAULT_CANVAS_PREFERENCES.background.color,
    );
  });
});
