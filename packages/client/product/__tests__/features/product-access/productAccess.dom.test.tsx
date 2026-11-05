import type { ProductAccess } from '@repo/api-contracts';
import { useMountEffect } from '@repo/shared/react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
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

it('can retry an unchanged verified access after a temporary failure', async () => {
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

/** A mounted task owner: replacing its runtime aborts real work, even if the UI looks identical. */
function RunningTask({ started }: { started(signal: AbortSignal): void }) {
  useMountEffect(() => {
    const owner = new AbortController();
    started(owner.signal);
    return () => owner.abort();
  });
  return <p>Task is working</p>;
}

it.each([
  new TypeError('Failed to fetch'),
  new TypeError('Load failed'),
  Object.assign(new Error('Could not verify product access'), { status: 503 }),
])(
  'keeps the verified runtime and its active task mounted through transient refresh failure: %s',
  async (failure) => {
    const { ProductAccessBoundary } =
      await import('@/features/product-access/ProductAccessBoundary');
    const { signedInProductAuth } = await import('../auth/_testProductRuntime');
    const base = signedInProductAuth();
    const verified = {
      ...base.session.getSnapshot(),
      expiresAt: Date.now() + 60_000,
    };
    const access = {
      schemaVersion: 1 as const,
      userId: 'test-user',
      edition: 'pro' as const,
      revision: '1',
    };
    const read = vi.fn(async (): Promise<ProductAccess> => access);
    const auth = {
      ...base,
      session: { ...base.session, getSnapshot: () => verified },
      access: { read },
    };
    const owners: AbortSignal[] = [];
    const view = render(
      <ProductAccessBoundary auth={auth}>
        {() => <RunningTask started={(signal) => owners.push(signal)} />}
      </ProductAccessBoundary>,
    );
    await screen.findByText('Task is working');
    expect(owners).toHaveLength(1);
    read.mockRejectedValueOnce(failure);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(owners[0]!.aborted).toBe(false);
    expect(screen.getByText('Task is working')).toBeTruthy();
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(read).toHaveBeenCalledTimes(3);
    expect(owners).toHaveLength(1);
    expect(owners[0]!.aborted).toBe(false);
    view.unmount();
    expect(owners[0]!.aborted).toBe(true);
  },
);

it('retires a verified runtime on authoritative denial and never resurrects its old grant after a later outage', async () => {
  const { ProductAccessBoundary } =
    await import('@/features/product-access/ProductAccessBoundary');
  const { signedInProductAuth } = await import('../auth/_testProductRuntime');
  const base = signedInProductAuth();
  const verified = {
    ...base.session.getSnapshot(),
    expiresAt: Date.now() + 60_000,
  };
  const access = {
    schemaVersion: 1 as const,
    userId: 'test-user',
    edition: 'pro' as const,
    revision: '1',
  };
  const read = vi.fn(async (): Promise<ProductAccess> => access);
  const auth = {
    ...base,
    session: { ...base.session, getSnapshot: () => verified },
    access: { read },
  };
  const owners: AbortSignal[] = [];
  render(
    <ProductAccessBoundary auth={auth}>
      {() => <RunningTask started={(signal) => owners.push(signal)} />}
    </ProductAccessBoundary>,
  );
  await screen.findByText('Task is working');
  read.mockRejectedValueOnce(
    Object.assign(new Error('Could not verify product access'), {
      status: 403,
    }),
  );
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(owners[0]!.aborted).toBe(true);
  expect(screen.queryByText('Task is working')).toBeNull();
  read.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(screen.queryByText('Task is working')).toBeNull();
  expect(owners).toHaveLength(1);
});

it.each([
  'expired',
  'signed-out',
  'another-account',
  'another-session',
  'malformed',
  'malformed-runtime',
  'malformed-network-proof',
  'malformed-network-json',
  'malformed-network-cause',
  'malformed-network-string',
] as const)(
  'retires active work instead of retaining a stale proof when %s',
  async (change) => {
    const { ProductAccessBoundary } =
      await import('@/features/product-access/ProductAccessBoundary');
    const { signedInProductAuth } = await import('../auth/_testProductRuntime');
    const { productAccessSchema } = await import('@repo/api-contracts');
    const base = signedInProductAuth();
    const initial = base.session.getSnapshot();
    if (initial.status !== 'authenticated')
      throw new Error('Expected authenticated fixture');
    const verified = { ...initial, expiresAt: Date.now() + 60_000 };
    let owner: import('@/features/auth/authSession').BrowserAuthSnapshot =
      verified;
    const access = {
      schemaVersion: 1 as const,
      userId: 'test-user',
      edition: 'pro' as const,
      revision: '1',
    };
    const read = vi.fn(async (): Promise<ProductAccess> => access);
    const auth = {
      ...base,
      session: { ...base.session, getSnapshot: () => owner },
      access: { read },
    };
    const tasks: AbortSignal[] = [];
    render(
      <ProductAccessBoundary auth={auth}>
        {() => <RunningTask started={(signal) => tasks.push(signal)} />}
      </ProductAccessBoundary>,
    );
    await screen.findByText('Task is working');
    if (change === 'expired')
      owner = { ...verified, expiresAt: Date.now() - 1 };
    else if (change === 'signed-out') owner = { status: 'unauthenticated' };
    else if (change === 'another-account')
      owner = {
        ...verified,
        principal: { ...verified.principal, userId: 'other-user' },
      };
    else if (change === 'another-session')
      owner = {
        ...verified,
        principal: { ...verified.principal, sessionId: 'other-session' },
      };
    if (change === 'malformed')
      read.mockImplementationOnce(async () =>
        productAccessSchema.parse({ schemaVersion: 99 }),
      );
    else if (change === 'malformed-runtime')
      read.mockRejectedValueOnce(
        new TypeError('Invalid product access response'),
      );
    else if (change === 'malformed-network-proof')
      read.mockImplementationOnce(async () =>
        productAccessSchema.parse({
          ...access,
          network: 'invalid proof field',
        }),
      );
    else if (change === 'malformed-network-json')
      read.mockRejectedValueOnce(
        new SyntaxError('Unexpected network token in JSON'),
      );
    else if (change === 'malformed-network-cause')
      read.mockRejectedValueOnce(
        new Error('Network request failed', {
          cause: new SyntaxError('Invalid JSON proof'),
        }),
      );
    else if (change === 'malformed-network-string')
      read.mockRejectedValueOnce('invalid network proof');
    else read.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(tasks[0]!.aborted).toBe(true);
    expect(screen.queryByText('Task is working')).toBeNull();
    expect(tasks).toHaveLength(1);
  },
);
