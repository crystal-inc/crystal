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
  expect(screen.queryByText('Connect Codex')).toBeNull();
  expect(screen.queryByText('Connect Claude Code')).toBeNull();
  // Availability is the composer's notice, not a caption under the picker.
  expect(screen.queryByRole('status')).toBeNull();
  await user.click(screen.getByRole('combobox', { name: 'AI model' }));
  const list = screen.getByRole('listbox');
  expect(within(list).getByText('Na tym urządzeniu')).toBeTruthy();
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
  expect(screen.queryByText('Connect Codex')).toBeNull();
  expect(screen.queryByText(/macOS/)).toBeNull();
  await user.click(screen.getByRole('combobox', { name: 'AI model' }));
  const list = screen.getByRole('listbox');
  expect(within(list).getByText('Na tym urządzeniu')).toBeTruthy();
  expect(
    within(list).getByText('Dostępne w aplikacji Crystal na macOS.'),
  ).toBeTruthy();
  // The note is not a choice.
  expect(within(list).getAllByRole('option')).toHaveLength(1);
  expect(within(list).queryByText('Device required')).toBeNull();
});

it.each([
  ['agent.executable-missing', 'Zainstaluj CLI'],
  ['agent.provider-not-authenticated', 'Zaloguj się'],
  ['agent.unsupported-version', 'Zaktualizuj'],
  ['agent.process-startup-failed', 'Nie udało się uruchomić'],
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
