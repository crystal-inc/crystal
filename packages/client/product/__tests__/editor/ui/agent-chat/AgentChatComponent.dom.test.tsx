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
  async ({ title, action, label }) => {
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
    expect(screen.getByText('Ready when you are.')).toBeTruthy();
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
