import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import {
  AgentChatComponent,
  type ChatComponentArtifact,
} from '@/features/editor/ui/agent-chat/AgentChatComponent';

afterEach(cleanup);
const card: ChatComponentArtifact = {
  kind: 'ui',
  component: 'action-card',
  id: 'action:project',
  title: 'Connect source',
  action: { type: 'connect-project', directory: '/projects/site' },
  references: [],
};
it('prevents duplicate pending clicks and allows another attempt after an action fails', async () => {
  const user = userEvent.setup();
  let rejectAction: (error: Error) => void = () => undefined;
  const execute = vi.fn(
    () =>
      new Promise<void>((_, reject) => {
        rejectAction = reject;
      }),
  );
  render(<AgentChatComponent artifact={card} onAction={execute} />);
  await user.click(screen.getByRole('button', { name: 'Connect' }));
  expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Connecting…' }));
  expect(execute).toHaveBeenCalledOnce();
  rejectAction(new Error('Frame no longer exists'));
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe(
      'Frame no longer exists',
    ),
  );
  expect(screen.getByRole('button').hasAttribute('disabled')).toBe(false);
  await user.click(screen.getByRole('button', { name: 'Connect' }));
  expect(execute).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).toBeNull();
});
it('offers the source chooser after a named folder fails to connect', async () => {
  const user = userEvent.setup();
  const onChooseProject = vi.fn();
  render(
    <AgentChatComponent
      artifact={{
        ...card,
        title: 'Connect the website folder',
        action: { type: 'connect-project', directory: '/missing/site' },
      }}
      onAction={async () => {
        throw new Error('The selected folder no longer exists.');
      }}
      errorAction={{ label: 'Choose another source', onClick: onChooseProject }}
    />,
  );

  expect(screen.getByText('Connect the website folder')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Connect' }));
  expect((await screen.findByRole('alert')).textContent).toContain(
    'no longer exists',
  );
  expect(onChooseProject).not.toHaveBeenCalled();
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Connect' }).disabled,
  ).toBe(false);
  await user.click(
    screen.getByRole('button', { name: 'Choose another source' }),
  );
  expect(onChooseProject).toHaveBeenCalledOnce();
});
it('leaves a card readable when its originating workspace is unavailable', () => {
  render(<AgentChatComponent artifact={card} />);
  expect(screen.getByText('Connect source')).toBeTruthy();
  expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true);
});

it('opens browser cards internally by default and uses a selected external browser only from the menu', async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async () => undefined);
  const browsers = {
    list: vi.fn(async () => [{ id: 'safari', name: 'Safari' }]),
    open: vi.fn(async () => undefined),
  };
  const webCard: ChatComponentArtifact = {
    ...card,
    action: { type: 'open-browser', url: 'https://example.com/preview' },
  };
  const queryClient = new QueryClient();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <AgentChatComponent
        artifact={webCard}
        onAction={execute}
        externalBrowsers={browsers}
      />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(browsers.list).toHaveBeenCalledOnce());
  expect(screen.getByText('example.com')).toBeTruthy();
  expect(screen.queryByRole('menu')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Show preview' }));
  expect(execute).toHaveBeenCalledExactlyOnceWith(webCard.action);
  expect(browsers.open).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole('button', { name: 'Open in another browser' }),
  );
  await user.click(await screen.findByRole('menuitem', { name: 'Safari' }));
  await waitFor(() =>
    expect(browsers.open).toHaveBeenCalledExactlyOnceWith(
      'https://example.com/preview',
      'safari',
    ),
  );
  expect(execute).toHaveBeenCalledOnce();

  const nextUrl = 'https://another.example/preview';
  view.rerender(
    <QueryClientProvider client={queryClient}>
      <AgentChatComponent
        key={nextUrl}
        artifact={{
          ...webCard,
          action: { type: 'open-browser', url: nextUrl },
        }}
        onAction={execute}
        externalBrowsers={browsers}
      />
    </QueryClientProvider>,
  );
  await user.click(
    screen.getByRole('button', { name: 'Open in another browser' }),
  );
  await user.click(screen.getByRole('menuitem', { name: 'Safari' }));
  expect(browsers.list).toHaveBeenCalledOnce();
  expect(browsers.open).toHaveBeenLastCalledWith(nextUrl, 'safari');
});

it('opens Crystal from the menu while the browser list is still loading', async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async () => undefined);
  const action = {
    type: 'open-browser',
    url: 'https://example.com/preview',
  } as const;
  const browsers = {
    list: vi.fn(() => new Promise<never>(() => undefined)),
    open: vi.fn(),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AgentChatComponent
        artifact={{ ...card, action }}
        onAction={execute}
        externalBrowsers={browsers}
      />
    </QueryClientProvider>,
  );
  await user.click(
    screen.getByRole('button', { name: 'Open in another browser' }),
  );
  expect(
    screen.getByRole('menuitem', { name: 'Loading browsers…' }),
  ).toBeTruthy();
  await user.click(screen.getByRole('menuitem', { name: 'Crystal' }));
  expect(execute).toHaveBeenCalledExactlyOnceWith(action);
  expect(browsers.open).not.toHaveBeenCalled();
});

it('keeps Copy link available when system browsers cannot be listed', async () => {
  const user = userEvent.setup();
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  const browsers = {
    list: vi.fn(async () => {
      throw new Error('Unavailable');
    }),
    open: vi.fn(),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AgentChatComponent
        artifact={{
          ...card,
          action: { type: 'open-browser', url: 'https://example.com/preview' },
        }}
        onAction={vi.fn()}
        externalBrowsers={browsers}
      />
    </QueryClientProvider>,
  );
  await user.click(
    screen.getByRole('button', { name: 'Open in another browser' }),
  );
  expect(
    await screen.findByRole('menuitem', {
      name: 'Could not load browsers. Retry',
    }),
  ).toBeTruthy();
  await user.click(screen.getByRole('menuitem', { name: 'Copy link' }));
  await waitFor(() =>
    expect(write).toHaveBeenCalledWith('https://example.com/preview'),
  );
  expect(browsers.open).not.toHaveBeenCalled();
  write.mockRestore();
});
