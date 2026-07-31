import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '@/shared/app-shell';

afterEach(cleanup);

describe('AppShell.Menu', () => {
  it('provides the shared navigation container for menu destinations', () => {
    render(
      <AppShell.Menu.Nav aria-label='Workspace navigation'>
        <AppShell.Menu.Link href='/recent'>Recent</AppShell.Menu.Link>
      </AppShell.Menu.Nav>,
    );

    const navigation = screen.getByRole('navigation', {
      name: 'Workspace navigation',
    });

    expect(
      navigation.querySelector('a')?.getAttribute('href'),
    ).toBe('/recent');
  });

  it('provides the shared list container for menu actions', () => {
    render(
      <AppShell.Menu.List aria-label='Chats'>
        <li>
          <AppShell.Menu.Button>Chat</AppShell.Menu.Button>
        </li>
      </AppShell.Menu.List>,
    );

    expect(screen.getByRole('list', { name: 'Chats' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Chat' })).toBeTruthy();
  });

  it('renders the current destination as a link', () => {
    render(
      <AppShell.Menu.Link href='/recent' current>
        Recent
      </AppShell.Menu.Link>,
    );

    const link = screen.getByRole('link', { name: 'Recent' });

    expect(link.getAttribute('href')).toBe('/recent');
    expect(link.getAttribute('aria-current')).toBe('page');
  });

  it('renders a pressed menu action as a button', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <AppShell.Menu.Button pressed onClick={onClick}>
        Chat
      </AppShell.Menu.Button>,
    );

    const button = screen.getByRole('button', { name: 'Chat' });

    expect(button.getAttribute('aria-pressed')).toBe('true');
    await user.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("defaults menu action buttons to type='button'", () => {
    render(<AppShell.Menu.Button>Chat</AppShell.Menu.Button>);

    expect(screen.getByRole('button', { name: 'Chat' }).getAttribute('type')).toBe(
      'button',
    );
  });

  it('renders a nested menu action as a button', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <AppShell.Menu.NestedButton onClick={onClick}>
        Project chat
      </AppShell.Menu.NestedButton>,
    );

    const button = screen.getByRole('button', { name: 'Project chat' });

    await user.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('renders disabled menu content without link or button semantics', () => {
    render(<AppShell.Menu.Disabled>Plugins</AppShell.Menu.Disabled>);

    const disabled = screen.getByText('Plugins');

    expect(disabled.getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByRole('link', { name: 'Plugins' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Plugins' })).toBeNull();
  });

  it('ignores unsafe interactive props injected into disabled content', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const unsafeProps = {
      onClick,
      role: 'button',
      tabIndex: 0,
    } as unknown as Parameters<typeof AppShell.Menu.Disabled>[0];
    render(
      <AppShell.Menu.Disabled {...unsafeProps}>
        Plugins
      </AppShell.Menu.Disabled>,
    );

    const disabled = screen.getByText('Plugins');

    await user.click(disabled);
    expect(onClick).not.toHaveBeenCalled();
    expect(disabled.getAttribute('role')).toBeNull();
    expect(disabled.getAttribute('tabindex')).toBeNull();
  });

  it('renders a section label', () => {
    render(<AppShell.Menu.SectionLabel>Projects</AppShell.Menu.SectionLabel>);

    expect(screen.getByText('Projects')).toBeTruthy();
  });

  it('provides a shared disclosure for collapsible menu sections', async () => {
    const user = userEvent.setup();
    render(
      <AppShell.Menu.Disclosure.Root defaultExpanded>
        <AppShell.Menu.Disclosure.Trigger>
          Projects
          <AppShell.Menu.Disclosure.Indicator />
        </AppShell.Menu.Disclosure.Trigger>
        <AppShell.Menu.Disclosure.Content>
          Project chats
        </AppShell.Menu.Disclosure.Content>
      </AppShell.Menu.Disclosure.Root>,
    );

    const trigger = screen.getByRole('button', { name: 'Projects' });

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Project chats')).toBeTruthy();

    await user.click(trigger);

    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Project chats')).toBeNull();
  });
});
