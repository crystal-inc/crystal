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
}> = [
  {
    title: 'Connect source',
    action: { type: 'connect-project', directory: '/projects/site' },
    label: 'Connect',
  },
  {
    title: 'Preview site',
    action: { type: 'open-browser', url: 'https://example.com' },
    label: 'Show preview',
  },
];

it.each(actionCards)(
  'renders $title from the catalog and recovers after a failed click',
  async ({ title, action, label }) => {
    const user = userEvent.setup();
    const execute = vi
      .fn(async (_action: AgentChatAction) => undefined)
      .mockRejectedValueOnce(new Error('This action could not finish.'));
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
    expect(screen.getByText('Ready when you are.')).toBeTruthy();
    expect(execute).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: label }));
    expect(execute).toHaveBeenCalledExactlyOnceWith(action);
    const error = await screen.findByRole('alert');
    expect(error.textContent).toBe('This action could not finish.');
    expect(error.classList.contains('text-app-label-muted')).toBe(true);
    expect(error.closest('.ai-chat-component')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: label }));
    expect(execute.mock.calls).toEqual([[action], [action]]);
    expect(screen.queryByRole('alert')).toBeNull();
  },
);

it('shows a safe fallback for each unrecognized runtime component', () => {
  const execute = vi.fn(async () => undefined);
  const artifact: ChatComponentArtifact = {
    kind: 'ui',
    component: 'action-card',
    id: 'ui:unknown',
    title: 'Future content',
    action: { type: 'open-browser', url: 'https://example.com' },
    references: [],
  };
  // Simulate historic content from a client with a newer catalog.
  const view = (component: string) => (
    <AgentChatComponent
      artifact={Object.assign({}, artifact, { component })}
      onAction={execute}
    />
  );

  const { rerender } = render(view('future-component'));
  expect(screen.getByText('This component is unavailable.')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  for (const component of ['__proto__', 'toString']) {
    rerender(view(component));
    expect(screen.getByText('This component is unavailable.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  }
  expect(execute).not.toHaveBeenCalled();
});

it('renders a read-only card and keeps linked action errors scoped to the current artifact', async () => {
  const user = userEvent.setup();
  const view = render(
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
    screen.getByRole<HTMLButtonElement>('button', { name: 'Show preview' })
      .disabled,
  ).toBe(true);
  expect(
    screen.getByText(
      'Open this conversation in its document to use this action.',
    ),
  ).toBeTruthy();
  expect(
    screen
      .getAllByRole('button')
      .every((button) => button.hasAttribute('disabled')),
  ).toBe(true);

  const message =
    'Frame no longer exists. See https://example.com/help to continue.';
  const execute = vi.fn(async () => {
    throw new Error(message);
  });
  const artifact: ChatComponentArtifact = {
    kind: 'ui',
    component: 'action-card',
    id: 'ui:first',
    title: 'Open the old frame',
    action: { type: 'open-browser', url: 'https://example.com/old' },
    references: [],
  };
  view.rerender(<AgentChatComponent artifact={artifact} onAction={execute} />);
  expect(execute).not.toHaveBeenCalled();
  expect(
    screen.queryByText(
      'Open this conversation in its document to use this action.',
    ),
  ).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Show preview' }));
  expect((await screen.findByRole('alert')).textContent).toBe(message);
  const link = screen.getByRole('link', { name: 'https://example.com/help' });
  expect(link.getAttribute('href')).toBe('https://example.com/help');
  expect(link.getAttribute('data-link-target')).toBe('external');

  view.rerender(
    <AgentChatComponent
      artifact={{
        ...artifact,
        id: 'ui:second',
        title: 'Open the new frame',
        action: { type: 'open-browser', url: 'https://example.com/new' },
      }}
      onAction={execute}
    />,
  );
  expect(screen.getByText('Open the new frame')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Show preview' })
      .disabled,
  ).toBe(false);
});

it('shows a useful fallback after action errors without a message', async () => {
  const user = userEvent.setup();
  const view = (id: string, error: unknown) => (
    <AgentChatComponent
      artifact={{
        kind: 'ui',
        component: 'action-card',
        id,
        title: 'Test animations',
        action: { type: 'open-browser', url: 'https://example.com/hero' },
        references: [],
      }}
      onAction={async () => {
        throw error;
      }}
    />
  );
  const { rerender } = render(view('ui:empty-error', new Error('')));
  await user.click(screen.getByRole('button', { name: 'Show preview' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'This action is unavailable.',
  );

  rerender(view('ui:undefined-error', undefined));
  expect(screen.queryByRole('alert')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Show preview' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    'This action is unavailable.',
  );
});
