import type { ReactNode } from 'react';
import { transferableAbortController } from 'node:util';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkspaceRef } from '@repo/workspace';
import * as platform from '@/platform';
import type { ProductServices } from '@/composition';
import { createProductServices } from '@/createProductServices';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import { WorkspaceDocumentBindingProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useAiMode } from '@/features/editor/core/hooks/useAiMode';
import {
  ProductAccessProvider,
  type ProductRuntimeContext,
} from '@/features/product-access/ProductAccessProvider';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { bindWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { signedInProductAuth } from '../../auth/_testProductRuntime';
import { fakeLocalAgentHost } from './_fakeLocalAgentHost';

const owned: ProductServices[] = [];
// Match Node's Request signal brand while these DOM tests exercise real transport routing.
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
afterEach(async () => {
  cleanup();
  await Promise.allSettled(owned.splice(0).map((s) => s.dispose?.()));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const localRef: WorkspaceRef = {
  workspaceId: 'local-doc',
  origin: { kind: 'local', accountId: 'test-user', libraryId: 'library' },
};
const hostedRef: WorkspaceRef = {
  workspaceId: 'hosted-doc',
  origin: {
    kind: 'hosted',
    endpoint: 'https://api.crystal.design',
    accountId: 'test-user',
    sessionId: 'test-session',
  },
};
const free: ProductRuntimeContext = {
  kind: 'local-library',
  accountId: 'test-user',
  libraryId: 'library',
};
const pro: ProductRuntimeContext = {
  kind: 'online',
  access: {
    schemaVersion: 1,
    userId: 'test-user',
    edition: 'pro',
    revision: '1',
  },
};

function withLocalAgent(localAgent: platform.LocalAgentHost | undefined) {
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({ ...host, localAgent });
}

function AgentPanelProbe() {
  const { available } = useAiMode();
  const models = useAgentModels();
  if (!available) return <p role='status'>AI is not available here</p>;
  return (
    <ul aria-label='Models'>
      {models.data?.models.map((model) => (
        <li key={model.id}>{model.displayName}</li>
      ))}
    </ul>
  );
}

function renderPanel(
  context: ProductRuntimeContext,
  ref: WorkspaceRef,
  services: ProductServices,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <ProductAccessProvider value={context}>
        <AgentSessionProvider service={services.agent}>
          <WorkspaceDocumentBindingProvider value={{ ref }}>
            {children}
          </WorkspaceDocumentBindingProvider>
        </AgentSessionProvider>
      </ProductAccessProvider>
    </QueryClientProvider>
  );
  return render(<AgentPanelProbe />, { wrapper });
}

it('Free local document shows the agent panel with only device models', async () => {
  const fake = fakeLocalAgentHost('local-doc');
  withLocalAgent(fake.host);
  const network = vi.spyOn(globalThis, 'fetch');
  const services = createProductServices({ context: free });
  owned.push(services);
  renderPanel(free, localRef, services);
  const list = await screen.findByRole('list', { name: 'Models' });
  await waitFor(() =>
    expect(list.querySelectorAll('li')).toHaveLength(1),
  );
  expect(screen.getByText('Claude Code')).toBeTruthy();
  expect(fake.host.fetch).toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
});

it('Pro Hosted model picker combines Crystal and the native CLI catalog', async () => {
  const fake = fakeLocalAgentHost('hosted-doc');
  withLocalAgent(fake.host);
  const network = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(
      Response.json({
        json: {
          models: [
            {
              id: 'crystal:vertex:model',
              displayName: 'Crystal',
              executionLocation: 'crystal',
              availability: 'available',
              vision: false,
            },
          ],
        },
      }),
    );
  const services = createProductServices({
    context: pro,
    session: signedInProductAuth().session,
  });
  owned.push(services);
  renderPanel(pro, hostedRef, services);
  await screen.findByText('Claude Code');
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'Crystal',
    'Claude Code',
  ]);
  expect(network).toHaveBeenCalledTimes(1);
  expect(fake.order).toContain('rpc:listModels');
});

it('a local document without the on-device agent offers no AI', async () => {
  withLocalAgent(undefined);
  const services = createProductServices({ context: free });
  owned.push(services);
  renderPanel(free, localRef, services);
  expect(
    screen.getByRole('status').textContent,
  ).toBe('AI is not available here');
});

it('Pro lists only device models for a local document even before it is current', async () => {
  bindWorkspaceDocumentRef(
    await WorkspaceTesting.open({ workspaceId: localRef.workspaceId }),
    localRef,
  );
  setCurrentDoc(null);
  const fake = fakeLocalAgentHost('local-doc');
  withLocalAgent(fake.host);
  const network = vi.spyOn(globalThis, 'fetch');
  const services = createProductServices({
    context: pro,
    session: signedInProductAuth().session,
  });
  owned.push(services);
  renderPanel(pro, localRef, services);
  await screen.findByText('Claude Code');
  expect(screen.getAllByRole('listitem')).toHaveLength(1);
  expect(network).not.toHaveBeenCalled();
});
