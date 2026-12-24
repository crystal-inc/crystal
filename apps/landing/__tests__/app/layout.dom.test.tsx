import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import RootLayout from '../../src/app/[locale]/layout';
import { LocaleSwitcher } from '../../src/components/locale-switcher';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/font/local', () => ({ default: () => ({ variable: 'inter' }) }));
vi.mock('next/script', () => ({ default: () => null }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('counts a page in its language, and changes language in the same view', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
  vi.stubGlobal('fetch', send);
  window.history.replaceState(null, '', '/ja/download?for=waitlist#receipt');
  render(
    await RootLayout({
      children: <LocaleSwitcher />,
      params: Promise.resolve({ locale: 'ja' }),
    }),
    { container: document },
  );
  expect(
    send.mock.calls.map(([, init]) => JSON.parse(String(init?.body))),
  ).toEqual([expect.objectContaining({ path: '/ja/download', locale: 'ja' })]);

  await userEvent.selectOptions(screen.getByRole('combobox'), 'es');
  expect(push).toHaveBeenCalledWith('/es/download?for=waitlist#receipt');
});
