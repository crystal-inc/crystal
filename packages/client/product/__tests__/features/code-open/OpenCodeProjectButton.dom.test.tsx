import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import * as platform from '@/platform';
import { OpenCodeProjectButton } from '@/features/code-open';

const status = { busy: false, step: '', project: null, seconds: 0 };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open({ native, answer }: { native: boolean; answer: () => Response }) {
  const fetch = vi.fn(async (_url: string) => answer());
  vi.stubGlobal('fetch', fetch);
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localAi: native ? ({ codeProject: vi.fn() } as never) : undefined,
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OpenCodeProjectButton
        importer={{ pick: vi.fn(), importFile: vi.fn() } as never}
      />
    </QueryClientProvider>,
  );
  return fetch;
}

it('is offered on a device whose code project service answers', async () => {
  open({ native: true, answer: () => Response.json(status) });
  expect(
    await screen.findByRole('button', { name: 'Open code project' }),
  ).toBeDefined();
});

it('asks nothing of the visitor’s own machine on the web', async () => {
  const fetch = open({ native: false, answer: () => Response.json(status) });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.queryByRole('button')).toBeNull();
});

it.each([
  ['a page', () => new Response('<!doctype html>')],
  ['another service', () => Response.json({ status: 'ok' })],
])('is not offered when %s answers on the port', async (_, answer) => {
  const fetch = open({ native: true, answer });
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByRole('button')).toBeNull();
});
