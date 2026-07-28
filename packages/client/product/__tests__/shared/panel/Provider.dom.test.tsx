import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Panel, type PanelContextValue } from '@/shared/panel';

describe('Panel.Provider', () => {
  afterEach(() => {
    cleanup();
  });

  it('injects panel geometry and actions into compound children', async () => {
    const user = userEvent.setup();
    const toggle = vi.fn();
    const value: PanelContextValue = {
      state: {
        collapsed: false,
        width: 321,
        side: 'right',
        offset: 17,
        topOffset: 42,
        ownGlass: false,
      },
      actions: {
        toggle,
        resize: vi.fn(),
      },
      meta: { minWidth: 200, maxWidth: 600 },
    };

    render(
      <Panel.Provider {...value}>
        <Panel.Root>
          <Panel.Header title='Properties' />
        </Panel.Root>
      </Panel.Provider>,
    );

    const root = screen.getByRole('complementary');
    expect(root.style.width).toBe('321px');
    expect(root.style.right).toBe('17px');
    expect(root.style.top).toBe('42px');

    await user.click(screen.getByRole('button', { name: 'Collapse panel' }));

    expect(toggle).toHaveBeenCalledOnce();
  });
});
