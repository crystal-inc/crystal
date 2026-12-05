import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import {
  useAppShellWorkSpaceController,
  WORK_SPACE_DEFAULT_WIDTH,
  WORK_SPACE_MAX_WIDTH,
} from '@/shared/app-shell';
import {
  editorPanelPersistence,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';

const TEST_COLLAPSED_KEY = 'panel:testWorkSpace:collapsed';

// The real editor adapter, with a caller-owned collapse key proving the shared
// controller still supports persistence even though editor workspaces opt out.
const persistence = editorPanelPersistence({
  sizeKey: EDITOR_STORAGE_KEYS.workSpaceWidth,
  collapsedKey: TEST_COLLAPSED_KEY,
});

function Harness({ openInitially = false }: { openInitially?: boolean }) {
  const panel = useAppShellWorkSpaceController({ persistence, openInitially });
  return (
    <>
      <span data-width={panel.state.size}>{String(panel.state.collapsed)}</span>
      <button type='button' onClick={panel.actions.toggle}>
        Toggle
      </button>
      <button
        type='button'
        onClick={() => panel.actions.resize(WORK_SPACE_MAX_WIDTH + 500)}
      >
        Overgrow
      </button>
      <button type='button' onClick={panel.actions.reset}>
        Reset
      </button>
    </>
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('useAppShellWorkSpaceController', () => {
  it('clamps, opens, and restores a mounted panel and its preferences', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    expect(screen.getByText('true').getAttribute('data-width')).toBe(
      String(WORK_SPACE_DEFAULT_WIDTH),
    );
    await user.click(screen.getByRole('button', { name: 'Toggle' }));
    await user.click(screen.getByRole('button', { name: 'Overgrow' }));
    expect(screen.getByText('false').getAttribute('data-width')).toBe(
      String(WORK_SPACE_MAX_WIDTH),
    );
    expect(localStorage.getItem('editor:panel:testWorkSpace:collapsed')).toBe(
      'false',
    );
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByText('true').getAttribute('data-width')).toBe(
      String(WORK_SPACE_DEFAULT_WIDTH),
    );
    expect(localStorage.getItem('editor:panel:testWorkSpace:collapsed')).toBe(
      'true',
    );
    expect(localStorage.getItem('editor:panel:workSpace:width')).toBe('340');
    await user.click(screen.getByRole('button', { name: 'Overgrow' }));
    expect(screen.getByText('true').getAttribute('data-width')).toBe(
      String(WORK_SPACE_MAX_WIDTH),
    );
  });

  it('starts open for a route-selected conversation despite collapsed persistence', () => {
    localStorage.setItem('editor:panel:testWorkSpace:collapsed', 'true');
    render(<Harness openInitially />);
    expect(screen.getByText('false')).toBeTruthy();
  });

  it('clamps a saved width from the previous resize range', () => {
    localStorage.setItem('editor:panel:workSpace:width', '900');

    render(<Harness />);

    expect(screen.getByText('true').getAttribute('data-width')).toBe('420');
  });

});
