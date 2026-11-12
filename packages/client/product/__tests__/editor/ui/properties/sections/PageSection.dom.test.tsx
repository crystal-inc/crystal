import { describe, it, expect, afterEach } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react';
import { renderWithDoc } from '../../../../_test-utils';
import { PageSection } from '@/features/editor/ui/properties/sections/PageSection';
import {
  DEFAULT_CANVAS_PREFERENCES,
  useCanvasPreferencesStore,
} from '@/features/editor/core/stores/canvasPreferences';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import type { WorkspaceDoc } from '@repo/workspace';

afterEach(() => {
  cleanup();
  useCanvasPreferencesStore.setState(DEFAULT_CANVAS_PREFERENCES);
  useActivePageStore.setState({ activePageId: null });
});

/** The section edits the ACTIVE page, so one has to be active. */
async function renderOnFirstPage() {
  const result = await renderWithDoc(<PageSection />);
  act(() =>
    useActivePageStore.setState({
      activePageId: result.doc.getPages()[0]!.id,
    }),
  );
  return result;
}

const pageBackground = (doc: WorkspaceDoc, index = 0) =>
  doc.getPages()[index]!.canvasBackground;

describe('PageSection (empty-state canvas properties section)', () => {
  it('renders collapsed by default — header present, body hidden', async () => {
    await renderWithDoc(<PageSection />);
    // The section header label is always rendered.
    expect(screen.getByText('Canvas properties')).toBeTruthy();
    expect(screen.queryByText('Canvas', { exact: true })).toBeNull();
    // The body (pattern segmented control) is NOT rendered while collapsed.
    expect(screen.queryByRole('button', { name: 'Dotted' })).toBeNull();
  });

  it("commits a typed canvas color to the active page, not the reader's default", async () => {
    const { user, doc } = await renderOnFirstPage();

    await user.click(screen.getByRole('button', { name: 'Canvas properties' }));
    await user.click(screen.getByRole('button', { name: /^#/ }));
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
    const { user, doc } = await renderWithDoc(<PageSection />, {
      setup: (workspace) => void workspace.addPage('Second'),
    });
    act(() =>
      useActivePageStore.setState({ activePageId: doc.getPages()[1]!.id }),
    );
    await user.click(screen.getByRole('button', { name: 'Canvas properties' }));
    await user.click(screen.getByRole('button', { name: 'Dotted' }));

    await waitFor(() => expect(pageBackground(doc, 1)?.pattern).toBe('dots'));
    expect(pageBackground(doc, 0)).toBe(null);
  });

  it('commits a canvas color drag to the page when the pointer is released', async () => {
    const { user, doc } = await renderOnFirstPage();

    await user.click(screen.getByRole('button', { name: 'Canvas properties' }));
    await user.click(screen.getByRole('button', { name: /^#/ }));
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
