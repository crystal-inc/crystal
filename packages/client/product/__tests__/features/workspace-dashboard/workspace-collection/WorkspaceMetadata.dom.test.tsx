import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkspaceId, WorkspaceSummary } from '@repo/workspace';
import { afterEach, expect, it, vi } from 'vitest';
import * as fileStatuses from '@/features/agent/hooks/useAgentFileStatuses';
import { WorkspaceListRowContent } from '@/features/workspace-dashboard/workspace-collection/workspace-card/WorkspaceListRowContent';
import { WorkspaceMetadata } from '@/features/workspace-dashboard/workspace-collection/workspace-card/WorkspaceMetadata';

vi.mock(
  '@/features/workspace-dashboard/workspace-collection/workspace-card/WorkspacePreviewImage',
  () => ({ WorkspacePreviewImage: () => null }),
);
vi.mock('@/features/agent/hooks/useAgentFileStatuses', { spy: true });

const NAME = 'Checkout, all states and errors';

const lastOpened = (at: Date) =>
  ({
    name: NAME,
    updatedAt: 1,
    lastOpenedAt: at.getTime(),
  }) as WorkspaceSummary;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('says the whole name of a file whose card is too narrow for it', async () => {
  render(<WorkspaceMetadata workspace={lastOpened(new Date())} />);
  await userEvent.hover(screen.getByText(NAME));
  expect(
    (await screen.findByRole('tooltip', { hidden: true })).textContent,
  ).toBe(NAME);
});

it.each([WorkspaceMetadata, WorkspaceListRowContent])(
  'says what the agent is up to in the file: %o',
  (Content) => {
    const status = vi.spyOn(fileStatuses, 'useAgentFileStatuses');
    status.mockReturnValue((id) => (id === 'checkout' ? 'done' : undefined));
    const workspace = {
      ...lastOpened(new Date()),
      id: 'checkout' as WorkspaceId,
      location: { kind: 'draft', userId: 'person' },
    } as WorkspaceSummary;
    const { rerender } = render(<Content workspace={workspace} />);
    expect(screen.getByText('Done')).toBeTruthy();
    rerender(
      <Content workspace={{ ...workspace, id: 'another' as WorkspaceId }} />,
    );
    expect(screen.queryByText('Done')).toBeNull();
    status.mockRestore();
  },
);

it.each([
  ['leaves out this year', new Date(2027, 0, 1, 0, 5), false],
  ['says last year, even an hour ago', new Date(2026, 11, 31, 23, 30), true],
])('%s', (_, at, year) => {
  vi.useFakeTimers({ now: new Date(2027, 0, 1, 0, 30) });
  const { container } = render(
    <WorkspaceMetadata workspace={lastOpened(at)} />,
  );
  expect(container.textContent?.includes(String(at.getFullYear()))).toBe(year);
});
