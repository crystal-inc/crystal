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
import { renderWithDoc } from '../../_test-utils';

// The real editor adapter, not a stub: the point of the persistence assertion
// below is to pin the production key format the editor template will supply.
const persistence = editorPanelPersistence({
  sizeKey: EDITOR_STORAGE_KEYS.workSpaceWidth,
  collapsedKey: EDITOR_STORAGE_KEYS.workSpaceCollapsed,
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
  it('starts closed at the default width', () => {
    render(<Harness />);

    const readout = screen.getByText('true');
    expect(readout.getAttribute('data-width')).toBe(
      String(WORK_SPACE_DEFAULT_WIDTH),
    );
  });

  it('opens on toggle and persists the open state', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Toggle' }));

    expect(screen.getByText('false')).toBeTruthy();
    expect(localStorage.getItem('editor:panel:workSpace:collapsed')).toBe(
      'false',
    );
  });

  it('starts open for a route-selected conversation despite collapsed persistence', async () => {
    localStorage.setItem('editor:panel:workSpace:collapsed', 'true');

    await renderWithDoc(<Harness openInitially />);

    expect(screen.getByText('false')).toBeTruthy();
  });

  it('clamps a resize to the maximum width', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Overgrow' }));

    expect(screen.getByText('true').getAttribute('data-width')).toBe(
      String(WORK_SPACE_MAX_WIDTH),
    );
  });

  it('restores the mounted panel to its closed default-width baseline', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Toggle' }));
    await user.click(screen.getByRole('button', { name: 'Overgrow' }));
    await user.click(screen.getByRole('button', { name: 'Reset' }));

    const readout = screen.getByText('true');
    expect(readout.getAttribute('data-width')).toBe(
      String(WORK_SPACE_DEFAULT_WIDTH),
    );
    expect(localStorage.getItem('editor:panel:workSpace:collapsed')).toBe(
      'true',
    );
    expect(localStorage.getItem('editor:panel:workSpace:width')).toBe('420');
  });
});
