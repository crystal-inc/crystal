import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { NavAnchor } from '../../src/components/nav-anchor';
import { OutboundLink } from '../../src/components/outbound-link';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubFetch() {
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
  vi.stubGlobal('fetch', send);
  return () =>
    send.mock.calls.map(([, options]) => JSON.parse(String(options?.body)));
}

it.each([
  ['https://github.com/crystal-inc/crystal', 'github'],
  ['https://github.com/crystal-inc/crystal/issues/new/choose', 'github-issues'],
  ['https://x.com/crystal_dsgn', 'x'],
])('counts a click to %s as %s', async (href, destination) => {
  const events = stubFetch();
  render(
    <OutboundLink href={href} placement='footer'>
      Go
    </OutboundLink>,
  );
  await userEvent.click(screen.getByRole('link'));
  expect(events()).toEqual([
    expect.objectContaining({
      event: 'outbound_link_clicked',
      destination,
      placement: 'footer',
      locale: 'en',
    }),
  ]);
});

it('does not count another site', async () => {
  const events = stubFetch();
  render(
    <OutboundLink href='https://example.com' placement='footer'>
      Go
    </OutboundLink>,
  );
  await userEvent.click(screen.getByRole('link'));
  expect(events()).toEqual([]);
});

it('still closes the menu it was followed from', async () => {
  stubFetch();
  const close = vi.fn();
  render(
    <NavAnchor
      href='https://github.com/crystal-inc/crystal'
      label='GitHub'
      onNavigate={close}
    />,
  );
  await userEvent.click(screen.getByRole('link'));
  expect(close).toHaveBeenCalledTimes(1);
});
