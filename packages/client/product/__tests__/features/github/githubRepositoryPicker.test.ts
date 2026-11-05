import { QueryClient } from '@tanstack/react-query';
import { createGithubRepositoryQueries } from '@/features/github/queries/githubRepositoryQueries';
import { afterEach, expect, it, vi } from 'vitest';
import type { RepositoryHost } from '@/platform/RepositoryHost';
import { createGithubRepositoryPicker } from '@/features/github/core/githubRepositoryPicker';

const queryClients: QueryClient[] = [];
afterEach(() => {
  for (const client of queryClients.splice(0)) client.clear();
});
const account = { id: 3, login: 'alex' };
const repository = {
  id: 9,
  owner: 'acme',
  name: 'website',
  fullName: 'acme/website',
  private: true,
  defaultBranch: 'main',
  htmlUrl: 'https://github.com/acme/website',
};
const tools = {
  git: { available: true, source: 'system' as const },
  github: { available: true, source: 'system' as const },
};
const project = {
  id: 'local-project',
  name: 'website',
  directory: '/tmp/crystal-fixture/project',
  status: 'ready' as const,
  workspaceId: 'document',
};
function setup() {
  const host = {
    status: vi.fn<RepositoryHost['status']>(async () => ({ tools, account })),
    connect: vi.fn<RepositoryHost['connect']>(async () => account),
    repositories: vi.fn<RepositoryHost['repositories']>(async () => ({
      account,
      repositories: [repository],
    })),
    clone: vi.fn<RepositoryHost['clone']>(async () => project),
  } satisfies RepositoryHost;
  const client = new QueryClient();
  queryClients.push(client);
  const reads = createGithubRepositoryQueries(client, host, [
    'crystal-user',
    'session',
  ]);
  const ports = {
    host,
    reads,
    workspaceId: 'document',
    isCurrent: vi.fn(() => true),
    assertCanEdit: vi.fn(),
    openProject: vi.fn(async () => {}),
    copyText: vi.fn(async () => {}),
    openExternal: vi.fn(async () => {}),
  };
  return {
    host,
    ports,
    client,
    reads,
    picker: createGithubRepositoryPicker(ports),
  };
}

it('reuses a valid local account without preparing, authorizing or importing on entry', async () => {
  const { picker, host } = setup();
  await picker.load();
  expect(picker.getSnapshot().phase).toBe('ready');
  expect(picker.getSnapshot().account).toEqual(account);
  expect(host.repositories).toHaveBeenCalledOnce();
  expect(host.connect).not.toHaveBeenCalled();
  expect(host.clone).not.toHaveBeenCalled();
  expect(picker.getSnapshot().selectedId).toBeNull();
  picker.dispose();
});

it('uses one Connect state for missing tools or absent/expired sign-in', async () => {
  const { picker, host } = setup();
  host.status.mockResolvedValueOnce({
    tools: {
      git: { available: false, source: null },
      github: { available: false, source: null },
    },
    account: null,
  });
  await picker.load();
  expect(picker.getSnapshot().phase).toBe('connect');
  host.status.mockResolvedValueOnce({ tools, account: null });
  await picker.load();
  expect(picker.getSnapshot().phase).toBe('connect');
  expect(host.connect).not.toHaveBeenCalled();
  picker.dispose();
});

it('connects explicitly through real preparation/authorization callbacks then loads the catalogue', async () => {
  const { picker, host } = setup();
  host.status.mockResolvedValueOnce({ tools, account: null });
  await picker.load();
  const phases: string[] = [];
  picker.subscribe(() => phases.push(picker.getSnapshot().phase));
  host.connect.mockImplementationOnce(
    async ({ onProgress, onAuthorization }) => {
      onProgress({
        tool: 'github',
        phase: 'downloading',
        receivedBytes: 20,
        totalBytes: 40,
      });
      onAuthorization({
        id: 'attempt',
        userCode: 'QKMX-WTRP',
        verificationUri: 'https://github.com/login/device',
      });
      expect(picker.getSnapshot().authorization?.userCode).toBe('QKMX-WTRP');
      return account;
    },
  );
  await picker.connect();
  expect(phases).toContain('preparing');
  expect(phases).toContain('authorizing');
  expect(picker.getSnapshot().phase).toBe('ready');
  expect(picker.getSnapshot().authorization).toBeNull();
  picker.dispose();
});

it('imports a selected repo with the displayed account identity and only opens the returned project', async () => {
  const { picker, host, ports } = setup();
  await picker.load();
  picker.select(9);
  await picker.openSelected();
  expect(host.clone).toHaveBeenCalledWith(
    'document',
    {
      kind: 'github',
      accountId: 3,
      repositoryId: 9,
      owner: 'acme',
      name: 'website',
    },
    expect.any(Function),
    expect.any(AbortSignal),
  );
  expect(ports.openProject).toHaveBeenCalledWith(project);
  expect(ports.assertCanEdit).toHaveBeenCalled();
  picker.dispose();
});

it('clears selection when filtering hides a repository and never imports a hidden choice', async () => {
  const { picker, host } = setup();
  await picker.load();
  picker.select(9);
  picker.setQuery('missing');
  await picker.openSelected();
  expect(picker.getSnapshot().selectedId).toBeNull();
  expect(host.clone).not.toHaveBeenCalled();
  picker.dispose();
});

it('keeps generic URL import independent from gh or GitHub sign-in', async () => {
  const { picker, host, ports } = setup();
  host.status.mockResolvedValueOnce({
    tools: {
      git: { available: false, source: null },
      github: { available: false, source: null },
    },
    account: null,
  });
  await picker.load();
  picker.setTab('url');
  picker.setUrl('git@gitlab.com:acme/brand-site.git');
  await picker.openSelected();
  expect(host.clone).toHaveBeenCalledWith(
    'document',
    { kind: 'url', url: 'git@gitlab.com:acme/brand-site.git' },
    expect.any(Function),
    expect.any(AbortSignal),
  );
  expect(host.connect).not.toHaveBeenCalled();
  expect(ports.openProject).toHaveBeenCalledWith(project);
  picker.dispose();
});

it('cancels the actual import and suppresses a late completion after retirement', async () => {
  const { picker, host, ports } = setup();
  let finish!: (value: typeof project) => void;
  let signal!: AbortSignal;
  host.clone.mockImplementationOnce(
    async (_workspace, _source, _progress, active) => {
      signal = active;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  );
  await picker.load();
  picker.select(9);
  const opening = picker.openSelected();
  await vi.waitFor(() => expect(host.clone).toHaveBeenCalledOnce());
  picker.dispose();
  ports.isCurrent.mockReturnValue(false);
  expect(signal.aborted).toBe(true);
  finish(project);
  await opening;
  expect(ports.openProject).not.toHaveBeenCalled();
});

it('treats a revoked GitHub grant as Connect without changing generic URL input', async () => {
  const { picker, host } = setup();
  await picker.load();
  picker.setUrl('https://gitlab.com/acme/site.git');
  picker.select(9);
  host.clone.mockRejectedValueOnce(new Error('REPOSITORY_AUTH_REQUIRED'));
  await picker.openSelected();
  expect(picker.getSnapshot().phase).toBe('connect');
  expect(picker.getSnapshot().account).toBeNull();
  expect(picker.getSnapshot().url).toBe('https://gitlab.com/acme/site.git');
  picker.dispose();
});

it('returns from URL to the cached list without loading again or losing the current filter', async () => {
  const { picker, host } = setup();
  await picker.load();
  picker.setQuery('website');
  picker.select(9);
  picker.setTab('url');
  picker.setTab('github');
  expect(picker.getSnapshot().phase).toBe('ready');
  await picker.load();
  expect(host.status).toHaveBeenCalledOnce();
  expect(host.repositories).toHaveBeenCalledOnce();
  expect(picker.getSnapshot().query).toBe('website');
  expect(picker.getSnapshot().selectedId).toBe(9);
  picker.dispose();
});

it('reuses QueryClient metadata after closing the picker and refetches on explicit Refresh', async () => {
  const { picker, ports, host } = setup();
  await picker.load();
  picker.dispose();
  const reopened = createGithubRepositoryPicker(ports);
  const opening = reopened.load();
  expect(reopened.getSnapshot().phase).toBe('ready');
  await opening;
  expect(host.status).toHaveBeenCalledOnce();
  expect(host.repositories).toHaveBeenCalledOnce();
  await reopened.refresh();
  expect(host.status).toHaveBeenCalledTimes(2);
  expect(host.repositories).toHaveBeenCalledTimes(2);
  reopened.dispose();
});

it('retires the old catalogue before changing GitHub accounts', async () => {
  const { picker, host, reads } = setup();
  await picker.load();
  const next = { id: 7, login: 'other-user' };
  const nextRepository = {
    ...repository,
    id: 10,
    owner: 'other-user',
    fullName: 'other-user/website',
  };
  host.connect.mockImplementationOnce(async () => {
    expect(reads.cachedRepositories(account.id)).toBeUndefined();
    expect(picker.getSnapshot().repositories).toEqual([]);
    return next;
  });
  host.repositories.mockResolvedValueOnce({
    account: next,
    repositories: [nextRepository],
  });
  await picker.connect();
  expect(picker.getSnapshot().account).toEqual(next);
  expect(picker.getSnapshot().repositories).toEqual([nextRepository]);
  expect(reads.cachedRepositories(account.id)).toBeUndefined();
  picker.dispose();
});

it('keeps cached metadata scoped to the Crystal session', async () => {
  const { picker, host, client } = setup();
  await picker.load();
  const other = createGithubRepositoryQueries(client, host, [
    'other-user',
    'other-session',
  ]);
  expect(other.cachedStatus()).toBeUndefined();
  expect(other.cachedRepositories(account.id)).toBeUndefined();
  await other.status(new AbortController().signal);
  expect(host.status).toHaveBeenCalledTimes(2);
  picker.dispose();
});

it('does not repopulate retired queries after a late native response', async () => {
  const { picker, host, reads } = setup();
  let complete!: (value: {
    account: typeof account;
    repositories: (typeof repository)[];
  }) => void;
  host.repositories.mockImplementationOnce(
    async () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const loading = picker.load();
  await vi.waitFor(() => expect(host.repositories).toHaveBeenCalledOnce());
  reads.clear();
  complete({ account, repositories: [repository] });
  await loading;
  expect(reads.cachedRepositories(account.id)).toBeUndefined();
  picker.dispose();
});

it('shares a pending list across tab switches instead of repeating or cancelling the read', async () => {
  const { picker, host } = setup();
  let complete!: (value: {
    account: typeof account;
    repositories: (typeof repository)[];
  }) => void;
  host.repositories.mockImplementationOnce(
    async () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const first = picker.load();
  await vi.waitFor(() => expect(host.repositories).toHaveBeenCalledOnce());
  picker.setTab('url');
  picker.setTab('github');
  complete({ account, repositories: [repository] });
  await first;
  await vi.waitFor(() => expect(picker.getSnapshot().phase).toBe('ready'));
  expect(host.status).toHaveBeenCalledOnce();
  expect(host.repositories).toHaveBeenCalledOnce();
  expect(picker.getSnapshot().repositories).toEqual([repository]);
  picker.dispose();
});

it('keeps the cached list visible while fetching stale metadata in the background', async () => {
  vi.useFakeTimers();
  const { picker, host, client } = setup();
  try {
    await picker.load();
    vi.advanceTimersByTime(60_001);
    const refreshing = picker.load();
    expect(picker.getSnapshot().phase).toBe('ready');
    expect(picker.getSnapshot().repositories).toEqual([repository]);
    await refreshing;
    expect(host.status).toHaveBeenCalledTimes(2);
    expect(host.repositories).toHaveBeenCalledTimes(2);
  } finally {
    picker.dispose();
    client.clear();
    vi.useRealTimers();
  }
});
