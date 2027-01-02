import { createRef } from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AgentCatalogDialog } from '@/features/settings/components/AgentCatalogDialog';

afterEach(cleanup);

const AGENTS = ['Cline', 'Gemini', 'Kimi'].map((name) => ({
  name,
  row: <p key={name}>{name}</p>,
}));

function dialog(open = true) {
  return (
    <AgentCatalogDialog
      agents={AGENTS}
      open={open}
      onClose={() => {}}
      returnFocus={createRef<HTMLButtonElement>()}
    />
  );
}

function results(): HTMLElement {
  return screen.getByText('Kimi').closest<HTMLElement>('.overflow-y-auto')!;
}

it('starts a search at its first match', async () => {
  const user = userEvent.setup();
  const view = render(dialog());
  fireEvent.scroll(results(), { target: { scrollTop: 300 } });

  await user.type(screen.getByRole('searchbox'), 'i');
  expect(results().scrollTop).toBe(0);

  // Back from an agent's instructions, too.
  view.rerender(dialog(false));
  view.rerender(dialog());
  expect(results().scrollTop).toBe(0);
});

it('comes back from the instructions where the list was left', async () => {
  const user = userEvent.setup();
  const view = render(dialog());
  await user.type(screen.getByRole('searchbox'), 'i');
  fireEvent.scroll(results(), { target: { scrollTop: 300 } });

  view.rerender(dialog(false));
  expect(screen.queryByRole('searchbox')).toBeNull();
  view.rerender(dialog());
  expect(results().scrollTop).toBe(300);
});
