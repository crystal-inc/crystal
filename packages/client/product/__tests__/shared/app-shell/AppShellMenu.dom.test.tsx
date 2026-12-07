import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '@/shared/app-shell';

afterEach(cleanup);

describe('AppShell.Menu', () => {
  it('exposes the current navigation destination and the list of chat actions', async () => {
    const user = userEvent.setup();
    const chooseChat = vi.fn();
    const submit = vi.fn();
    render(
      <>
        <AppShell.Menu.Nav aria-label='Workspace navigation'>
          <AppShell.Menu.Link href='/recent' current>
            Recent
          </AppShell.Menu.Link>
        </AppShell.Menu.Nav>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <AppShell.Menu.List aria-label='Chats'>
            <li>
              <AppShell.Menu.Button pressed onClick={chooseChat}>
                Chat
              </AppShell.Menu.Button>
            </li>
          </AppShell.Menu.List>
        </form>
      </>,
    );
    const navigation = screen.getByRole('navigation', {
      name: 'Workspace navigation',
    });
    const link = within(navigation).getByRole('link', { name: 'Recent' });
    expect(link.getAttribute('href')).toBe('/recent');
    expect(link.getAttribute('aria-current')).toBe('page');

    const actions = screen.getByRole('list', { name: 'Chats' });
    const button = within(actions).getByRole('button', { name: 'Chat' });
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.getAttribute('type')).toBe('button');
    await user.click(button);
    expect(chooseChat).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
  });

  it('keeps disabled content out of keyboard and pointer navigation', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const unsafeProps = {
      onClick,
      role: 'button',
      tabIndex: 0,
    } as unknown as Parameters<typeof AppShell.Menu.Disabled>[0];
    render(
      <AppShell.Menu.Disabled {...unsafeProps}>Plugins</AppShell.Menu.Disabled>,
    );

    const disabled = screen.getByText('Plugins');
    expect(disabled.getAttribute('aria-disabled')).toBe('true');
    expect(disabled.getAttribute('role')).toBeNull();
    expect(disabled.getAttribute('tabindex')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Plugins' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Plugins' })).toBeNull();
    await user.click(disabled);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('activates a nested menu action and removes it when its disclosure closes', async () => {
    const user = userEvent.setup();
    const chooseProject = vi.fn();
    render(
      <AppShell.Menu.Disclosure.Root defaultExpanded>
        <AppShell.Menu.Disclosure.Trigger>
          Projects
          <AppShell.Menu.Disclosure.Indicator />
        </AppShell.Menu.Disclosure.Trigger>
        <AppShell.Menu.Disclosure.Content>
          <AppShell.Menu.NestedButton onClick={chooseProject}>
            Project chat
          </AppShell.Menu.NestedButton>
        </AppShell.Menu.Disclosure.Content>
      </AppShell.Menu.Disclosure.Root>,
    );

    const trigger = screen.getByRole('button', { name: 'Projects' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Project chat' }));
    expect(chooseProject).toHaveBeenCalledOnce();
    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'Project chat' })).toBeNull();
    expect(screen.queryByText('Project chat')).toBeNull();
  });
});
