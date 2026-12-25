import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import * as platform from '@/platform';
import type { CodeOpenHost } from '@/platform';
import { OpenCodeProjectButton } from '@/features/code-open';

const status = { busy: false, step: '', project: null, seconds: 0 };
const summary = {
  name: 'shop',
  technology: 'next',
  screens: 12,
  found: 14,
  opened: 13,
  left: 1,
  layers: 4200,
  seconds: 31,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const importFile = vi.fn(async () => 'opened');

function open(codeOpen: CodeOpenHost | undefined) {
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    // another capability of the same device says nothing of this one
    localAi: { codeProject: vi.fn() } as never,
    codeOpen,
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OpenCodeProjectButton importer={{ pick: vi.fn(), importFile }} />
    </QueryClientProvider>,
  );
}

const row = () => screen.queryByRole('button', { name: 'Open code project' });

it('opens the project the person chose as a new file, where the service runs', async () => {
  const file = new File(['zip'], 'shop.crystal');
  open({
    status: async () => status,
    open: async () => ({ file, summary }),
  });
  await waitFor(() => expect(row()).not.toBeNull());
  await userEvent.click(row()!);
  await waitFor(() => expect(importFile).toHaveBeenCalledWith(file));
  await waitFor(() => expect(row()).not.toBeNull());
});

it('is not offered on a device without the service', async () => {
  open(undefined);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(row()).toBeNull();
});

it('is not offered while the service does not run', async () => {
  const ask = vi.fn(async () => null);
  open({ status: ask, open: vi.fn() });
  await waitFor(() => expect(ask).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(row()).toBeNull();
});
