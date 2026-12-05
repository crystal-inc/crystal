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

it('groups equal model names, hides unavailable choices and labels the selected location', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const { rerender } = render(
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
  expect(onChange).toHaveBeenCalledExactlyOnceWith('crystal');

  for (const [value, location, otherLocation] of [
    ['local', 'On this device', 'AI Crystal'],
    ['crystal', 'AI Crystal', 'On this device'],
  ] as const) {
    rerender(
      <AiModelSelect models={models} value={value} onChange={onChange} />,
    );
    const trigger = screen.getByRole('combobox', { name: 'AI model' });
    expect(within(trigger).getByLabelText(location)).toBeTruthy();
    expect(within(trigger).queryByLabelText(otherLocation)).toBeNull();
    expect(trigger.textContent).toBe('Same name');
  }
  expect(onChange).toHaveBeenCalledTimes(1);
});

it('updates the empty local group for each diagnostic while the hosted model stays selected', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const hosted = [models[1]!];
  const { rerender } = render(
    <AiModelSelect
      models={hosted}
      value='crystal'
      onChange={onChange}
      diagnostics={[
        { code: 'agent.device-required', message: 'Device required' },
      ]}
    />,
  );
  expect(screen.queryByText(/macOS/)).toBeNull();
  await user.click(screen.getByRole('combobox', { name: 'AI model' }));
  const list = within(screen.getByRole('listbox'));
  expect(list.queryByText('On this device')).toBeNull();
  expect(screen.queryByText('Connect Codex')).toBeNull();
  expect(list.getByText('Available in the Crystal macOS app.')).toBeTruthy();
  expect(list.getAllByRole('option')).toHaveLength(1);
  expect(list.queryByText('Device required')).toBeNull();

  let previousNotice = 'Available in the Crystal macOS app.';
  for (const [code, message] of [
    ['agent.executable-missing', 'Install this provider’s CLI'],
    ['agent.provider-not-authenticated', 'Sign in'],
    ['agent.unsupported-version', 'Update'],
    ['agent.process-startup-failed', 'Could not start'],
  ] as const) {
    rerender(
      <AiModelSelect
        models={hosted}
        value='crystal'
        onChange={onChange}
        diagnostics={[{ code, message: 'Unavailable' }]}
      />,
    );
    expect(screen.queryByRole('status')).toBeNull();
    const options = within(screen.getByRole('listbox'));
    expect(options.getByText(new RegExp(message))).toBeTruthy();
    expect(options.queryByText(new RegExp(previousNotice))).toBeNull();
    expect(options.getAllByRole('option')).toHaveLength(1);
    expect(
      options.getByRole('option', { name: 'Same name', selected: true }),
    ).toBeTruthy();
    previousNotice = message;
  }
  expect(onChange).not.toHaveBeenCalled();
});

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
          id: 'device:codex-cli:gpt-6.1-sol',
          displayName: 'GPT-6.1 Sol',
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

it('keeps a pinned release labelled while the newest permitted option changes', async () => {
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
  ).toEqual(['GPT-5.9 Sol']);
  await user.click(list.getByRole('option', { name: 'GPT-5.9 Sol' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('gpt-5.9-sol');
  const updatedCatalogue: AgentModelSummary[] = [
    ...catalogue,
    {
      id: 'gpt-5.10-sol',
      displayName: 'GPT-5.10 Sol',
      executionLocation: 'crystal',
      availability: 'available',
    },
  ];
  rerender(
    <AiModelSelect
      models={updatedCatalogue}
      value='gpt-5.7-sol'
      onChange={onChange}
    />,
  );
  expect(trigger.textContent).toContain('GPT-5.7 Sol');
  await user.click(trigger);
  list = within(screen.getByRole('listbox'));
  expect(
    list.getAllByRole('option').map((option) => option.textContent),
  ).toEqual(['GPT-5.10 Sol']);
  expect(onChange).toHaveBeenCalledTimes(1);

  rerender(
    <AiModelSelect
      models={updatedCatalogue.map((model) =>
        model.id === 'gpt-5.9-sol'
          ? { ...model, availability: 'unavailable' }
          : model,
      )}
      value='gpt-5.7-sol'
      onChange={onChange}
      allowedModelIds={['gpt-5.7-sol', 'gpt-5.8-sol', 'gpt-5.9-sol']}
    />,
  );
  expect(trigger.textContent).toContain('GPT-5.7 Sol');
  expect(
    within(screen.getByRole('listbox'))
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['GPT-5.8 Sol']);
  expect(onChange).toHaveBeenCalledExactlyOnceWith('gpt-5.9-sol');
});
