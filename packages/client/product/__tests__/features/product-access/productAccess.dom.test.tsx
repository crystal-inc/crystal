import { cleanup, render, screen } from '@testing-library/react';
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
          edition: 'full',
          revision: '2',
        },
      }}
    >
      <Capabilities />
      <OnlineOnly />
    </ProductAccessProvider>,
  );
  expect(screen.getByText('AI enabled')).toBeTruthy();
  expect(screen.getByText('full')).toBeTruthy();
});

it('can retry an unchanged verified access after a temporary failure', async () => {
  const { ProductAccessBoundary } =
    await import('@/features/product-access/ProductAccessBoundary');
  const { signedInProductAuth } = await import('../auth/_testProductRuntime');
  const { fireEvent } = await import('@testing-library/react');
  const { vi } = await import('vitest');
  const value = {
    schemaVersion: 1 as const,
    userId: 'test-user',
    edition: 'full' as const,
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
  read.mockRejectedValueOnce(new Error('Network unavailable'));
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
    edition: 'full' as const,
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
            : { ...full, edition: 'local' as const, revision: '2' };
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
  await screen.findByText('full');
  fireEvent(window, new Event('focus'));
  fireEvent(window, new Event('focus'));
  await screen.findByText('local');
  await act(async () => {
    release(full);
    await delayed;
  });
  expect(screen.queryByText('full')).toBeNull();
  expect(screen.getByText('local')).toBeTruthy();
});

it('revalidates access in an active window without waiting for a focus event', async () => {
  const { ProductAccessBoundary } =
    await import('@/features/product-access/ProductAccessBoundary');
  const { signedInProductAuth } = await import('../auth/_testProductRuntime');
  const { act } = await import('@testing-library/react');
  const { vi } = await import('vitest');
  vi.useFakeTimers();
  try {
    let edition: 'full' | 'local' = 'full',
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
    expect(screen.getByText('full')).toBeTruthy();
    edition = 'local';
    revision = '2';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(screen.getByText('local')).toBeTruthy();
  } finally {
    cleanup();
    vi.useRealTimers();
  }
});
