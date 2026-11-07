import { QueryClient } from '@tanstack/react-query';
import type { CodeProject } from '@repo/api-contracts';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { createBrowserAuthSession } from '@/features/auth/authSession';
import { connectGithubRepository } from '@/features/editor/core/code-projects/connectGithubRepository';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import type { RepositoryHost } from '@/platform/RepositoryHost';

const cleanup: Array<() => Promise<void>> = [];
const account = { id: 42, login: 'developer' };
const repository = {
  id: 1,
  owner: 'Example',
  name: 'website',
  fullName: 'Example/website',
  private: true,
  defaultBranch: 'main',
  htmlUrl: 'https://github.com/Example/website',
};
const exactUrl = { kind: 'url', url: 'https://github.com/example/website.git' };
const githubSource = {
  kind: 'github',
  accountId: 42,
  repositoryId: 1,
  owner: 'Example',
  name: 'website',
};

afterEach(async () => {
  setCurrentDoc(null);
  for (const dispose of cleanup.splice(0)) await dispose();
});

async function fixture() {
  const document = await WorkspaceTesting.open({ workspaceId: 'design' });
  setCurrentDoc(document);
  const authentication = createBrowserAuthSession({
    baseUrl: 'https://crystal.test',
    fetch: async () =>
      Response.json({
        principal: {
          userId: 'designer',
          sessionId: 'session',
          email: 'designer@example.test',
          roles: ['user'],
        },
        csrfToken: 'proof',
        expiresAt: Date.now() + 3600_000,
        refreshAfter: Date.now() + 3500_000,
        providers: [],
      }),
  });
  const client = new QueryClient();
  cleanup.push(async () => {
    authentication.invalidate();
    client.clear();
    await document.destroy();
  });
  await authentication.bootstrap();
  const project: CodeProject = {
    id: 'checkout',
    workspaceId: 'design',
    name: 'website',
    directory: '/projects/website',
    status: 'ready',
    connected: true,
  };
  const host = {
    status: vi.fn<RepositoryHost['status']>().mockResolvedValue({
      tools: {
        git: { available: true, source: 'system' },
        github: { available: true, source: 'system' },
      },
      account,
    }),
    repositories: vi.fn<RepositoryHost['repositories']>().mockResolvedValue({
      account,
      repositories: [repository],
    }),
    clone: vi.fn<RepositoryHost['clone']>().mockResolvedValue(project),
    connect: vi.fn<RepositoryHost['connect']>(),
  };
  const signal = new AbortController().signal;
  return {
    host,
    project,
    connect: () =>
      connectGithubRepository({
        document,
        authentication,
        client,
        host,
        repositoryUrl: 'https://github.com/example/website.git/',
        signal,
      }),
  };
}

it('clones the exact URL when GitHub CLI is unavailable', async () => {
  const { connect, host, project } = await fixture();
  host.status.mockResolvedValue({
    tools: {
      git: { available: true, source: 'system' },
      github: { available: false, source: null },
    },
    account: null,
  });

  await expect(connect()).resolves.toEqual(project);
  expect(
    host.clone.mock.calls.map(([workspace, source]) => [workspace, source]),
  ).toEqual([['design', exactUrl]]);
  expect(host.repositories).not.toHaveBeenCalled();
});

it.each(['status', 'repositories', 'clone'] as const)(
  'clones the exact URL when GitHub %s returns a provider error',
  async (operation) => {
    const { connect, host, project } = await fixture();
    host[operation].mockRejectedValueOnce(
      new Error('REPOSITORY_PROVIDER_UNAVAILABLE'),
    );

    await expect(connect()).resolves.toEqual(project);
    expect(host.clone.mock.calls.map(([, source]) => source)).toEqual(
      operation === 'clone' ? [githubSource, exactUrl] : [exactUrl],
    );
  },
);

it('uses the verified account and repository for a matching private repository', async () => {
  const { connect, host, project } = await fixture();

  await expect(connect()).resolves.toEqual(project);
  expect(host.clone.mock.calls.map(([, source]) => source)).toEqual([
    githubSource,
  ]);
});

it('stops when the account changes during discovery', async () => {
  const { connect, host } = await fixture();
  host.repositories.mockResolvedValue({
    account: { id: 43, login: 'another-account' },
    repositories: [repository],
  });

  await expect(connect()).rejects.toThrow(/account changed/i);
  expect(host.clone).not.toHaveBeenCalled();
});

it('stops when the document is retired during a catalogue failure', async () => {
  const { connect, host } = await fixture();
  host.repositories.mockImplementationOnce(async () => {
    setCurrentDoc(null);
    throw new Error('REPOSITORY_PROVIDER_UNAVAILABLE');
  });

  await expect(connect()).rejects.toThrow(/cancelled/i);
  expect(host.clone).not.toHaveBeenCalled();
});

it('reports how to retry or connect GitHub when direct cloning fails', async () => {
  const { connect, host } = await fixture();
  host.repositories.mockRejectedValueOnce(
    new Error('REPOSITORY_PROVIDER_UNAVAILABLE'),
  );
  host.clone.mockRejectedValueOnce(new Error('REPOSITORY_CLONE_FAILED'));

  await expect(connect()).rejects.toThrow(
    /check.*repository url.*try again.*choose another source.*connect github/i,
  );
  expect(host.clone.mock.calls.map(([, source]) => source)).toEqual([exactUrl]);
});
