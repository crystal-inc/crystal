import {
  cleanup,
  render,
  screen,
  within,
} from '@testing-library/react';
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
  expect(within(list).getByText('On this device')).toBeTruthy();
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
  expect(within(list).getByText('On this device')).toBeTruthy();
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
  render(<AiModelSelect value='device:claude-code-cli:sonnet' onChange={onChange} models={[
    { id: 'device:claude-code-cli:sonnet', displayName: 'Claude Sonnet', executionLocation: 'device', availability: 'available' },
    { id: 'device:claude-code-cli:opus', displayName: 'Claude Opus', executionLocation: 'device', availability: 'available' },
    { id: 'device:codex-cli:gpt-test', displayName: 'GPT Test', executionLocation: 'device', availability: 'available' },
  ]} />);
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
