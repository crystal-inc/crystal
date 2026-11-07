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
