import type { AgentChatAction } from '@repo/api-contracts';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import {
  AgentChatComponent,
  type ChatComponentArtifact,
} from '@/features/editor/ui/agent-chat/AgentChatComponent';

afterEach(cleanup);

const actionCards: ReadonlyArray<{
  title: string;
  action: AgentChatAction;
  label: string;
  destination?: string;
}> = [
  {
    title: 'Connect source',
    action: { type: 'connect-project', directory: '/projects/site' },
    label: 'Connect',
    destination: '/projects/site',
  },
  {
    title: 'Connect repository',
    action: {
      type: 'connect-project',
      repositoryUrl: 'https://github.com/acme/website',
    },
    label: 'Connect',
    destination: 'acme/website',
  },
  {
    title: 'Test animations',
    action: { type: 'open-focus', pageId: 'page', nodeId: 'hero' },
    label: 'Open',
  },
  {
    title: 'Preview site',
    action: { type: 'open-browser', url: 'https://example.com' },
    label: 'Open',
  },
];

it.each(actionCards)(
  'renders $title from the component catalog and executes only when clicked',
  async ({ title, action, label, destination }) => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => undefined);
    const artifact: ChatComponentArtifact = {
      kind: 'ui',
      component: 'action-card',
      id: 'ui:action',
      title,
      description: 'Ready when you are.',
      action,
      references: [],
    };

    render(<AgentChatComponent artifact={artifact} onAction={execute} />);

    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(destination ?? 'Ready when you are.')).toBeTruthy();
    expect(execute).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: label }));
    expect(execute).toHaveBeenCalledExactlyOnceWith(action);
  },
);

it('keeps catalog cards readable without an action dispatcher', () => {
  render(
    <AgentChatComponent
      artifact={{
        kind: 'ui',
        component: 'action-card',
        id: 'ui:read-only',
        title: 'Preview site',
        action: { type: 'open-browser', url: 'https://example.com' },
        references: [],
      }}
    />,
  );

  expect(screen.getByText('Preview site')).toBeTruthy();
  expect(
    screen
      .getAllByRole('button')
      .every((button) => button.hasAttribute('disabled')),
  ).toBe(true);
});

it('keeps an older card without a project target readable and inactive', () => {
  const execute = vi.fn(async () => undefined);
  render(
    <AgentChatComponent
      artifact={{
        kind: 'ui',
        component: 'action-card',
        id: 'ui:old',
        title: 'Connect project',
        action: { type: 'connect-project' },
        references: [],
      }}
      onAction={execute}
    />,
  );
  expect(screen.getByText('Choose a project from the chat menu')).toBeTruthy();
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Connect' }).disabled,
  ).toBe(true);
});

it('keeps links in shared component errors clickable in the external browser', async () => {
  const user = userEvent.setup();
  render(
    <AgentChatComponent
      artifact={{
        kind: 'ui',
        component: 'action-card',
        id: 'ui:error-link',
        title: 'Open preview',
        action: { type: 'open-focus', pageId: 'page', nodeId: 'hero' },
        references: [],
      }}
      onAction={async () => {
        throw new Error('See https://example.com/help to continue.');
      }}
    />,
  );

  await user.click(screen.getByRole('button', { name: 'Open' }));
  const link = await screen.findByRole('link', {
    name: 'https://example.com/help',
  });
  expect(link.getAttribute('href')).toBe('https://example.com/help');
  expect(link.getAttribute('data-link-target')).toBe('external');
});

it.each(['future-component', '__proto__', 'toString'])(
  'shows a safe fallback for an unrecognized runtime component %s',
  (component) => {
    const execute = vi.fn(async () => undefined);
    const artifact: ChatComponentArtifact = {
      kind: 'ui',
      component: 'action-card',
      id: 'ui:unknown',
      title: 'Future content',
      action: { type: 'open-browser', url: 'https://example.com' },
      references: [],
    };
    // Simulate historic content from a client with a newer component catalog.
    Object.assign(artifact, { component });

    render(<AgentChatComponent artifact={artifact} onAction={execute} />);

    expect(screen.getByText('This component is unavailable.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(execute).not.toHaveBeenCalled();
  },
);

it('retires an action error when a different artifact replaces the component', async () => {
  const user = userEvent.setup();
  const execute = vi.fn(async () => {
    throw new Error('Frame no longer exists');
  });
  const artifact: ChatComponentArtifact = {
    kind: 'ui',
    component: 'action-card',
    id: 'ui:first',
    title: 'Open the old frame',
    action: { type: 'open-focus', pageId: 'page', nodeId: 'old' },
    references: [],
  };
  const view = render(
    <AgentChatComponent artifact={artifact} onAction={execute} />,
  );
  await user.click(screen.getByRole('button', { name: 'Open' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Frame no longer exists',
  );

  view.rerender(
    <AgentChatComponent
      artifact={{
        ...artifact,
        id: 'ui:second',
        title: 'Open the new frame',
        action: { type: 'open-focus', pageId: 'page', nodeId: 'new' },
      }}
      onAction={execute}
    />,
  );
  expect(screen.getByText('Open the new frame')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Open' }).disabled,
  ).toBe(false);
});

it.each(actionCards)(
  'uses the shared muted error presentation for $title and clears it on retry',
  async ({ title, action, label }) => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => undefined);
    execute.mockRejectedValueOnce(new Error('This action could not finish.'));
    render(
      <AgentChatComponent
        artifact={{
          kind: 'ui',
          component: 'action-card',
          id: `ui:error:${action.type}`,
          title,
          action,
          references: [],
        }}
        onAction={execute}
      />,
    );

    await user.click(screen.getByRole('button', { name: label }));
    const error = await screen.findByRole('alert');
    expect(error.textContent).toBe('This action could not finish.');
    expect(error.classList.contains('text-app-label-muted')).toBe(true);
    expect(error.closest('.ai-chat-component')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: label }));
    expect(execute).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  },
);

it.each([new Error(''), undefined])(
  'shows a useful fallback when an action rejects without an error message',
  async (error) => {
    const user = userEvent.setup();
    render(
      <AgentChatComponent
        artifact={{
          kind: 'ui',
          component: 'action-card',
          id: 'ui:empty-error',
          title: 'Test animations',
          action: { type: 'open-focus', pageId: 'page', nodeId: 'hero' },
          references: [],
        }}
        onAction={async () => {
          throw error;
        }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This action is unavailable.',
    );
  },
);
