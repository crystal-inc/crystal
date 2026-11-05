import { cleanup, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { ProductAccessProvider } from '@/features/product-access/ProductAccessProvider';
import {
  useProductAccess,
  useProductCapability,
} from '@/features/product-access/useProductAccess';
function Capabilities() {
  return (
    <p>{useProductCapability('crystal-ai') ? 'AI enabled' : 'Local tools'}</p>
  );
}
function OnlineOnly() {
  return <p>{useProductAccess().edition}</p>;
}
afterEach(cleanup);
it('default-denies cloud capabilities and distinguishes offline identity from a server grant', () => {
  const view = render(<Capabilities />);
  expect(screen.getByText('Local tools')).toBeTruthy();
  view.rerender(
    <ProductAccessProvider
      value={{
        kind: 'local-library',
        accountId: 'account',
        libraryId: 'library',
      }}
    >
      <Capabilities />
    </ProductAccessProvider>,
  );
  expect(screen.getByText('Local tools')).toBeTruthy();
  view.rerender(
    <ProductAccessProvider
      value={{
        kind: 'online',
        access: {
          schemaVersion: 1,
          userId: 'account',
          edition: 'pro',
          revision: '2',
        },
      }}
    >
      <Capabilities />
      <OnlineOnly />
    </ProductAccessProvider>,
  );
  expect(screen.getByText('AI enabled')).toBeTruthy();
  expect(screen.getByText('pro')).toBeTruthy();
});

it('keeps verified access mounted through a temporary re-check failure', async () => {
  const { ProductAccessBoundary } =
    await import('@/features/product-access/ProductAccessBoundary');
  const { signedInProductAuth } = await import('../auth/_testProductRuntime');
  const { fireEvent, act } = await import('@testing-library/react');
  const { vi } = await import('vitest');
  const value = {
    schemaVersion: 1 as const,
    userId: 'test-user',
    edition: 'pro' as const,
    revision: '1',
  };
  const read = vi.fn(async () => value);
  const auth = { ...signedInProductAuth(), access: { read } };
  let mounts = 0;
  function Product() {
    const [id] = useState(() => ++mounts);
    return <p>Product ready {id}</p>;
  }
  render(
    <ProductAccessBoundary auth={auth}>{() => <Product />}</ProductAccessBoundary>,
  );
  await screen.findByText('Product ready 1');
  for (const failure of [
    new Error('Network unavailable'),
    Object.assign(new Error('Could not verify product access'), {
      status: 500,
    }),
  ]) {
    read.mockRejectedValueOnce(failure);
    await act(async () => {
      fireEvent(window, new Event('focus'));
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(read.mock.calls.length));
    expect(screen.getByText('Product ready 1')).toBeTruthy();
  }
  expect(mounts).toBe(1);
});

it('shows a refused re-check and can retry it', async () => {
  const { ProductAccessBoundary } =
    await import('@/features/product-access/ProductAccessBoundary');
  const { signedInProductAuth } = await import('../auth/_testProductRuntime');
  const { fireEvent } = await import('@testing-library/react');
  const { vi } = await import('vitest');
  const value = {
    schemaVersion: 1 as const,
    userId: 'test-user',
    edition: 'pro' as const,
    revision: '1',
  };
  const read = vi.fn(async () => value);
  const auth = { ...signedInProductAuth(), access: { read } };
  render(
    <ProductAccessBoundary auth={auth}>
      {() => <p>Product ready</p>}
    </ProductAccessBoundary>,
  );
  await screen.findByText('Product ready');
  read.mockRejectedValueOnce(
    Object.assign(new Error('Could not verify product access'), {
      status: 403,
    }),
  );
  fireEvent(window, new Event('focus'));
  await screen.findByText('Crystal could not verify product access.');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByText('Product ready');
});

it('keeps autocomplete controls out of a local-only document', async () => {
  const { CanvasAutocompletePreference } =
    await import('@/features/editor/ui/properties/sections/CanvasAutocompletePreference');
  render(
    <ProductAccessProvider
      value={{
        kind: 'local-library',
        accountId: 'test-user',
        libraryId: 'library',
      }}
    >
      <CanvasAutocompletePreference />
    </ProductAccessProvider>,
  );
  expect(screen.queryByLabelText('Canvas autocomplete')).toBeNull();
  expect(screen.queryByText('Canvas autocomplete')).toBeNull();
});

it('ignores a late full response after a newer local access proof', async () => {
  const { ProductAccessBoundary } =
    await import('@/features/product-access/ProductAccessBoundary');
  const { signedInProductAuth } = await import('../auth/_testProductRuntime');
  const { act, fireEvent } = await import('@testing-library/react');
  let release!: (value: import('@repo/api-contracts').ProductAccess) => void;
  const delayed = new Promise<import('@repo/api-contracts').ProductAccess>(
    (resolve) => (release = resolve),
  );
  let calls = 0;
  const full = {
    schemaVersion: 1 as const,
    userId: 'test-user',
    edition: 'pro' as const,
    revision: '1',
  };
  const auth = {
    ...signedInProductAuth(),
    access: {
      async read() {
        calls++;
        return calls === 2
          ? delayed
          : calls === 1
            ? full
            : { ...full, edition: 'free' as const, revision: '2' };
      },
    },
  };
  render(
    <ProductAccessBoundary auth={auth}>
      {(context) => (
        <p>{context.kind === 'online' ? context.access.edition : 'offline'}</p>
      )}
    </ProductAccessBoundary>,
  );
  await screen.findByText('pro');
  fireEvent(window, new Event('focus'));
  fireEvent(window, new Event('focus'));
  await screen.findByText('free');
  await act(async () => {
    release(full);
    await delayed;
  });
  expect(screen.queryByText('pro')).toBeNull();
  expect(screen.getByText('free')).toBeTruthy();
});

it('revalidates access in an active window without waiting for a focus event', async () => {
  const { ProductAccessBoundary } =
    await import('@/features/product-access/ProductAccessBoundary');
  const { signedInProductAuth } = await import('../auth/_testProductRuntime');
  const { act } = await import('@testing-library/react');
  const { vi } = await import('vitest');
  vi.useFakeTimers();
  try {
    let edition: 'pro' | 'free' = 'pro',
      revision = '1';
    const auth = {
      ...signedInProductAuth(),
      access: {
        async read() {
          return {
            schemaVersion: 1 as const,
            userId: 'test-user',
            edition,
            revision,
          };
        },
      },
    };
    render(
      <ProductAccessBoundary auth={auth}>
        {(context) => (
          <p>
            {context.kind === 'online' ? context.access.edition : 'offline'}
          </p>
        )}
      </ProductAccessBoundary>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText('pro')).toBeTruthy();
    edition = 'free';
    revision = '2';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(screen.getByText('free')).toBeTruthy();
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});
