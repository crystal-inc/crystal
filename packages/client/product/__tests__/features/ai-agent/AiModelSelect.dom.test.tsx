import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgentModelSummary } from '@repo/api-contracts';
import { AiModelSelect } from '@/features/ai-agent/ui/AiModelSelect';

afterEach(cleanup);

const models: AgentModelSummary[] = [
  {
    id: 'local',
    displayName: 'Same name',
    executionLocation: 'device',
    availability: 'available',
  },
  {
    id: 'crystal',
    displayName: 'Same name',
    executionLocation: 'crystal',
    availability: 'available',
  },
  {
    id: 'missing-cli',
    displayName: 'Missing CLI',
    executionLocation: 'device',
    availability: 'unavailable',
    unavailableReason: 'agent.executable-missing',
  },
];

it('groups equal display names by execution location and never offers an unavailable model', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <AiModelSelect models={models} value='missing-cli' onChange={onChange} />,
  );
  // Availability is the composer's notice, not a caption under the picker.
  expect(screen.queryByRole('status')).toBeNull();
  await user.click(screen.getByRole('combobox', { name: 'AI model' }));
  const list = screen.getByRole('listbox');
  expect(within(list).queryByText('On this device')).toBeNull();
  expect(within(list).getByText('AI Crystal')).toBeTruthy();
  expect(
    within(list).getAllByRole('option', { name: 'Same name' }),
  ).toHaveLength(2);
  expect(
    within(list).queryByRole('option', { name: 'Missing CLI' }),
  ).toBeNull();
  await user.click(
    within(list).getAllByRole('option', { name: 'Same name' })[1]!,
  );
  expect(onChange).toHaveBeenCalledWith('crystal');
});

it('explains a missing local executor only inside the empty local group', async () => {
  const user = userEvent.setup();
  render(
    <AiModelSelect
      models={[models[1]!]}
      value='crystal'
      onChange={() => undefined}
      diagnostics={[
        { code: 'agent.device-required', message: 'Device required' },
      ]}
    />,
  );
  expect(screen.queryByText(/macOS/)).toBeNull();
  await user.click(screen.getByRole('combobox', { name: 'AI model' }));
  const list = screen.getByRole('listbox');
  expect(within(list).queryByText('On this device')).toBeNull();
  expect(screen.queryByText('Connect Codex')).toBeNull();
  expect(
    within(list).getByText('Available in the Crystal macOS app.'),
  ).toBeTruthy();
  // The note is not a choice.
  expect(within(list).getAllByRole('option')).toHaveLength(1);
  expect(within(list).queryByText('Device required')).toBeNull();
});

it.each([
  ['agent.executable-missing', 'Install this provider’s CLI'],
  ['agent.provider-not-authenticated', 'Sign in'],
  ['agent.unsupported-version', 'Update'],
  ['agent.process-startup-failed', 'Could not start'],
] as const)(
  'explains local %s under the local group while Crystal AI stays selected',
  async (code, message) => {
    const user = userEvent.setup();
    render(
      <AiModelSelect
        models={[models[1]!]}
        value='crystal'
        onChange={() => undefined}
        diagnostics={[{ code, message: 'Unavailable' }]}
      />,
    );
    expect(screen.queryByRole('status')).toBeNull();
    await user.click(screen.getByRole('combobox', { name: 'AI model' }));
    expect(
      within(screen.getByRole('listbox')).getByText(new RegExp(message)),
    ).toBeTruthy();
  },
);

it.each([
  ['local', 'On this device'],
  ['crystal', 'AI Crystal'],
] as const)(
  'names the chosen %s model alone and marks where it runs with a labelled icon',
  (value, location) => {
    render(
      <AiModelSelect
        models={models}
        value={value}
        onChange={() => undefined}
      />,
    );
    const trigger = screen.getByRole('combobox', { name: 'AI model' });
    expect(within(trigger).getByLabelText(location)).toBeTruthy();
    expect(trigger.textContent).toContain('Same name');
    expect(trigger.textContent).not.toContain('/');
  },
);

it('names local engines and their sign-in while preserving distinct model variants', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(
    <AiModelSelect
      value='device:claude-code-cli:sonnet'
      onChange={onChange}
      models={[
        {
          id: 'device:claude-code-cli:sonnet',
          displayName: 'Claude Sonnet',
          executionLocation: 'device',
          availability: 'available',
        },
        {
          id: 'device:claude-code-cli:opus',
          displayName: 'Claude Opus',
          executionLocation: 'device',
          availability: 'available',
        },
        {
          id: 'device:codex-cli:gpt-test',
          displayName: 'GPT Test',
          executionLocation: 'device',
          availability: 'available',
        },
      ]}
    />,
  );
  await user.click(screen.getByRole('combobox', { name: 'AI model' }));
  const list = within(screen.getByRole('listbox'));
  expect(list.getByText('Claude')).toBeTruthy();
  expect(list.getByText('Codex')).toBeTruthy();
  expect(list.getByText('via your Claude Code sign-in')).toBeTruthy();
  expect(list.getByText('via your Codex sign-in')).toBeTruthy();
  expect(list.getByRole('option', { name: 'Claude Sonnet' })).toBeTruthy();
  await user.click(list.getByRole('option', { name: 'Claude Opus' }));
  expect(onChange).toHaveBeenCalledWith('device:claude-code-cli:opus');
});

it('keeps an older pinned model labelled while offering only the newest two family releases', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const catalogue: AgentModelSummary[] = ['5.7', '5.8', '5.9'].map(
    (version) => ({
      id: `gpt-${version}-sol`,
      displayName: `GPT-${version} Sol`,
      executionLocation: 'crystal',
      availability: 'available',
    }),
  );
  const { rerender } = render(
    <AiModelSelect
      models={catalogue}
      value='gpt-5.7-sol'
      onChange={onChange}
    />,
  );
  const trigger = screen.getByRole('combobox', { name: 'AI model' });
  expect(trigger.textContent).toContain('GPT-5.7 Sol');
  expect(within(trigger).getByLabelText('AI Crystal')).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();
  await user.click(trigger);
  let list = within(screen.getByRole('listbox'));
  expect(
    list.getAllByRole('option').map((option) => option.textContent),
  ).toEqual(['GPT-5.8 Sol', 'GPT-5.9 Sol']);
  await user.click(list.getByRole('option', { name: 'GPT-5.9 Sol' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('gpt-5.9-sol');
  rerender(
    <AiModelSelect
      models={[
        ...catalogue,
        {
          id: 'gpt-5.10-sol',
          displayName: 'GPT-5.10 Sol',
          executionLocation: 'crystal',
          availability: 'available',
        },
      ]}
      value='gpt-5.7-sol'
      onChange={onChange}
    />,
  );
  expect(trigger.textContent).toContain('GPT-5.7 Sol');
  await user.click(trigger);
  list = within(screen.getByRole('listbox'));
  expect(
    list.getAllByRole('option').map((option) => option.textContent),
  ).toEqual(['GPT-5.9 Sol', 'GPT-5.10 Sol']);
  expect(onChange).toHaveBeenCalledTimes(1);
});

it('applies availability and allowed-model constraints before limiting family releases', async () => {
  const user = userEvent.setup();
  render(
    <AiModelSelect
      models={['5.7', '5.8', '5.9', '5.10'].map((version) => ({
        id: `gpt-${version}-sol`,
        displayName: `GPT-${version} Sol`,
        executionLocation: 'crystal',
        availability: version === '5.9' ? 'unavailable' : 'available',
      }))}
      value='gpt-5.7-sol'
      onChange={() => undefined}
      allowedModelIds={['gpt-5.7-sol', 'gpt-5.8-sol', 'gpt-5.9-sol']}
    />,
  );
  await user.click(screen.getByRole('combobox', { name: 'AI model' }));
  expect(
    within(screen.getByRole('listbox'))
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['GPT-5.7 Sol', 'GPT-5.8 Sol']);
});
