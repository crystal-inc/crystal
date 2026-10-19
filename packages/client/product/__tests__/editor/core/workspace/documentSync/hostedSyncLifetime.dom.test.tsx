import 'fake-indexeddb/auto';
import { transferableAbortController } from 'node:util';
import { StrictMode, useState } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  DocumentSyncProvider,
  useDocumentSync,
} from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { createLocalDocumentSync } from '@/features/editor/core/workspace/documentSync/createLocalDocumentSync';
import { signedInProductAuth } from '../../../../features/auth/_testProductRuntime';

beforeEach(() => {
  vi.stubGlobal(
    'AbortSignal',
    Object.getPrototypeOf(transferableAbortController().signal).constructor,
  );
  vi.stubGlobal(
    'AbortController',
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Consumer() {
  const sync = useDocumentSync();
  const [state, setState] = useState('idle');
  return (
    <button
      onClick={() => {
        void sync?.waitForReady('current-editor').then(
          () => setState('connected'),
          () => setState('failed'),
        );
      }}
    >
      {state}
    </button>
  );
}

it('acquires real hosted sync per StrictMode setup and never dispatches the retired acquisition', async () => {
  const subscriptions = new Set<() => void>();
  const session = {
    ...signedInProductAuth().session,
    subscribe: (listener: () => void) => {
      subscriptions.add(listener);
      return () => {
        subscriptions.delete(listener);
      };
    },
  };
  const calls: Request[] = [];
  let releaseNetwork!: () => void;
  const networkReady = new Promise<void>((resolve) => {
    releaseNetwork = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (request: Request) => {
      calls.push(request);
      await networkReady;
      return Response.json({ status: 'existing', generation: 1 });
    }),
  );
  let starts = 0;
  const createDocumentSync = () => {
    const runtime = createLocalDocumentSync({
      baseUrl: 'https://api.crystal.test',
      session,
    });
    return {
      ...runtime,
      start() {
        const stop = runtime.start();
        const label =
          ++starts === 1 ? 'retired-acquisition' : 'current-acquisition';
        void runtime.waitForReady(label).catch(() => {});
        return stop;
      },
    };
  };
  const view = render(
    <StrictMode>
      <DocumentSyncProvider
        session={session}
        createDocumentSync={createDocumentSync}
      >
        <Consumer />
      </DocumentSyncProvider>
    </StrictMode>,
  );
  try {
    expect(starts).toBe(2);
    fireEvent.click(await screen.findByRole('button', { name: 'idle' }));
    expect(screen.queryByRole('button', { name: 'connected' })).toBeNull();
    await waitFor(() =>
      expect(
        calls.some((request) =>
          request.url.endsWith('/current-acquisition/probe'),
        ),
      ).toBe(true),
    );
    expect(
      calls.some((request) => request.url.includes('retired-acquisition')),
    ).toBe(false);
    await act(async () => releaseNetwork());
    expect(
      await screen.findByRole('button', { name: 'connected' }),
    ).toBeTruthy();
    expect(
      calls.every(
        (request) =>
          request.headers.get('x-crystal-csrf') === 'test-csrf-proof',
      ),
    ).toBe(true);
    view.unmount();
    await act(async () => {});
    expect(subscriptions.size).toBe(0);
  } finally {
    view.unmount();
  }
});
