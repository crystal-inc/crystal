import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import {
  useAppShellWorkSpaceController,
  WORK_SPACE_DEFAULT_WIDTH,
  WORK_SPACE_MAX_WIDTH,
} from '@/shared/app-shell';

function Harness() {
  const panel = useAppShellWorkSpaceController();
  return (
    <>
      <span data-width={panel.state.width}>{String(panel.state.collapsed)}</span>
      <button type='button' onClick={panel.actions.toggle}>
        Toggle
      </button>
      <button
        type='button'
        onClick={() => panel.actions.resize(WORK_SPACE_MAX_WIDTH + 500)}
      >
        Overgrow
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

  it('clamps a resize to the maximum width', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole('button', { name: 'Overgrow' }));

    expect(screen.getByText('true').getAttribute('data-width')).toBe(
      String(WORK_SPACE_MAX_WIDTH),
    );
  });
});
