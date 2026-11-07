import type {
  CodeProject,
  LocalGithubAccount,
  LocalGithubRepository,
  RepositoryAuthorization,
  RepositorySource,
  RepositoryToolProgress,
  RepositoryToolsStatus,
} from '@repo/api-contracts';
import type { RepositoryHost } from '@/platform/RepositoryHost';
import { githubErrorMessage, repositoryErrorCode } from './githubErrors';

export type GithubPickerSnapshot = {
  readonly phase:
    | 'loading'
    | 'unavailable'
    | 'connect'
    | 'preparing'
    | 'authorizing'
    | 'ready'
    | 'opening'
    | 'opened';
  readonly tab: 'github' | 'url';
  readonly account: LocalGithubAccount | null;
  readonly tools: RepositoryToolsStatus | null;
  readonly repositories: readonly LocalGithubRepository[];
  readonly query: string;
  readonly accountFilter: string;
  readonly selectedId: number | null;
  readonly url: string;
  readonly authorization: RepositoryAuthorization | null;
  readonly copiedCode: boolean;
  readonly progress: RepositoryToolProgress | null;
  readonly projectName: string | null;
  readonly error: string | null;
};
type RepositoryStatus = Awaited<ReturnType<RepositoryHost['status']>>;
type RepositoryCatalogue = Awaited<ReturnType<RepositoryHost['repositories']>>;
export interface GithubRepositoryReads {
  status(signal: AbortSignal): Promise<RepositoryStatus>;
  cachedStatus(): RepositoryStatus | undefined;
  repositories(
    accountId: number,
    signal: AbortSignal,
  ): Promise<RepositoryCatalogue>;
  cachedRepositories(accountId: number): RepositoryCatalogue | undefined;
  clear(): void;
}
interface PickerPorts {
  reads: GithubRepositoryReads;
  host: RepositoryHost;
  workspaceId: string;
  isCurrent(): boolean;
  assertCanEdit(): void;
  openExternal(url: string): Promise<void>;
  copyText(text: string): Promise<void>;
  openProject(project: CodeProject): Promise<void>;
}

export function githubRepositorySource(
  accountId: number,
  repository: LocalGithubRepository,
): Extract<RepositorySource, { kind: 'github' }> {
  return {
    kind: 'github',
    accountId,
    repositoryId: repository.id,
    owner: repository.owner,
    name: repository.name,
  };
}

/** One device/document lifetime; missing and expired sign-in share the same Connect state. */
export function createGithubRepositoryPicker(ports: PickerPorts) {
  let snapshot: GithubPickerSnapshot = {
    phase: 'loading',
    tab: 'github',
    account: null,
    tools: null,
    repositories: [],
    query: '',
    accountFilter: 'all',
    selectedId: null,
    url: '',
    authorization: null,
    copiedCode: false,
    progress: null,
    projectName: null,
    error: null,
  };
  let disposed = false;
  let operation: AbortController | null = null;
  const listeners = new Set<() => void>();
  const current = () => !disposed && ports.isCurrent();
  function publish(patch: Partial<GithubPickerSnapshot>) {
    if (!current()) return;
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  }
  function begin() {
    operation?.abort();
    const next = new AbortController();
    operation = next;
    return next;
  }
  const active = (attempt: AbortController) =>
    current() && operation === attempt && !attempt.signal.aborted;
  function fail(
    error: unknown,
    attempt: AbortController,
    phase: GithubPickerSnapshot['phase'],
  ) {
    if (!active(attempt)) return;
    const needsAccount =
      snapshot.tab === 'github' &&
      ['REPOSITORY_AUTH_REQUIRED', 'REPOSITORY_ACCOUNT_CHANGED'].includes(
        repositoryErrorCode(error) ?? '',
      );
    if (needsAccount) ports.reads.clear();
    publish({
      phase: needsAccount ? 'connect' : phase,
      authorization: null,
      progress: null,
      error: githubErrorMessage(error),
      ...(needsAccount
        ? { account: null, repositories: [], selectedId: null }
        : {}),
    });
  }
  function showCatalogue(result: RepositoryCatalogue) {
    const selectedId =
      snapshot.account?.id === result.account.id ? snapshot.selectedId : null;
    publish({
      phase: 'ready',
      account: result.account,
      repositories: result.repositories,
      selectedId: result.repositories.some(
        (repository) => repository.id === selectedId,
      )
        ? selectedId
        : null,
      authorization: null,
      progress: null,
      error: null,
    });
  }
  async function catalogue(
    account: LocalGithubAccount,
    attempt: AbortController,
  ) {
    const cached = ports.reads.cachedRepositories(account.id);
    if (cached) showCatalogue(cached);
    else
      publish({
        phase: 'loading',
        repositories: [],
        selectedId: null,
        authorization: null,
        progress: null,
      });
    const result = await ports.reads.repositories(account.id, attempt.signal);
    if (active(attempt)) showCatalogue(result);
  }
  async function load() {
    if (!current()) return;
    const attempt = begin();
    const cachedStatus = ports.reads.cachedStatus();
    const account = cachedStatus ? cachedStatus.account : snapshot.account;
    const cached = account
      ? ports.reads.cachedRepositories(account.id)
      : undefined;
    if (cached) showCatalogue(cached);
    else
      publish({
        phase: cachedStatus && !account ? 'connect' : 'loading',
        error: null,
        authorization: null,
        progress: null,
      });
    try {
      const status = await ports.reads.status(attempt.signal);
      if (!active(attempt)) return;
      const changed = snapshot.account?.id !== status.account?.id;
      publish({
        tools: status.tools,
        account: status.account,
        ...(changed ? { selectedId: null, repositories: [] } : {}),
      });
      if (!status.account) {
        publish({ phase: 'connect', repositories: [], selectedId: null });
        return;
      }
      await catalogue(status.account, attempt);
    } catch (error) {
      fail(error, attempt, snapshot.account ? 'ready' : 'connect');
    }
  }
  const visibleRepositories = () =>
    snapshot.repositories.filter(
      (repository) =>
        (snapshot.accountFilter === 'all' ||
          repository.owner.toLowerCase() ===
            snapshot.accountFilter.toLowerCase()) &&
        repository.fullName
          .toLowerCase()
          .includes(snapshot.query.trim().toLowerCase()),
    );
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    visibleRepositories,
    load,
    refresh() {
      if (!current()) return Promise.resolve();
      ports.reads.clear();
      return load();
    },
    setTab(tab: GithubPickerSnapshot['tab']) {
      if (!current() || tab === snapshot.tab) return;
      operation?.abort();
      publish({
        tab,
        authorization: null,
        progress: null,
        error: null,
        phase: 'ready',
      });
      if (tab === 'github') void load();
    },
    setQuery(query: string) {
      publish({ query, selectedId: null });
    },
    setAccount(accountFilter: string) {
      publish({ accountFilter, selectedId: null });
    },
    setUrl(url: string) {
      publish({ url, error: null });
    },
    select(selectedId: number) {
      if (
        snapshot.phase === 'ready' &&
        visibleRepositories().some((repository) => repository.id === selectedId)
      )
        publish({ selectedId });
    },
    async connect() {
      if (
        !current() ||
        ['preparing', 'authorizing', 'opening'].includes(snapshot.phase)
      )
        return;
      const attempt = begin();
      ports.reads.clear();
      publish({
        phase: 'authorizing',
        account: null,
        repositories: [],
        authorization: null,
        copiedCode: false,
        progress: null,
        error: null,
        selectedId: null,
      });
      try {
        const account = await ports.host.connect(
          {
            onProgress: (progress) => {
              if (active(attempt)) publish({ phase: 'preparing', progress });
            },
            onAuthorization: (authorization) => {
              if (active(attempt))
                publish({
                  phase: 'authorizing',
                  authorization,
                  progress: null,
                });
            },
          },
          attempt.signal,
        );
        if (!active(attempt)) return;
        publish({ account, query: '', accountFilter: 'all' });
        await catalogue(account, attempt);
      } catch (error) {
        fail(error, attempt, 'connect');
      }
    },
    async openAuthorization() {
      const authorization = snapshot.authorization;
      if (
        !current() ||
        !authorization ||
        authorization.verificationUri !== 'https://github.com/login/device'
      )
        return;
      try {
        await ports.openExternal(authorization.verificationUri);
      } catch {
        publish({ error: 'GitHub couldn’t be opened. Try again.' });
      }
    },
    async copyCode() {
      const authorization = snapshot.authorization;
      if (!current() || !authorization) return;
      try {
        await ports.copyText(authorization.userCode);
        if (snapshot.authorization?.id === authorization.id)
          publish({ copiedCode: true });
      } catch {
        publish({ error: 'The code couldn’t be copied. Enter it on GitHub.' });
      }
    },
    async openSelected() {
      if (
        !current() ||
        ['preparing', 'opening', 'authorizing'].includes(snapshot.phase)
      )
        return;
      const repository = visibleRepositories().find(
        (repository) => repository.id === snapshot.selectedId,
      );
      let source: RepositorySource;
      if (snapshot.tab === 'url') {
        const url = snapshot.url.trim();
        if (!url) return;
        source = { kind: 'url', url };
      } else {
        if (!repository || !snapshot.account || snapshot.phase !== 'ready')
          return;
        source = githubRepositorySource(snapshot.account.id, repository);
      }
      const attempt = begin();
      publish({
        phase: 'opening',
        projectName:
          source.kind === 'github' ? repository!.fullName : source.url,
        error: null,
        progress: null,
      });
      try {
        ports.assertCanEdit();
        const project = await ports.host.clone(
          ports.workspaceId,
          source,
          (progress) => {
            if (active(attempt))
              publish({
                phase: progress.phase === 'ready' ? 'opening' : 'preparing',
                progress,
              });
          },
          attempt.signal,
        );
        if (!active(attempt)) return;
        if (
          project.workspaceId !== ports.workspaceId ||
          project.status !== 'ready'
        )
          throw new Error('REPOSITORY_CLONE_FAILED');
        ports.assertCanEdit();
        await ports.openProject(project);
        if (active(attempt))
          publish({
            phase: 'opened',
            projectName: project.name,
            progress: null,
          });
      } catch (error) {
        fail(
          error,
          attempt,
          snapshot.account || snapshot.tab === 'url' ? 'ready' : 'connect',
        );
      }
    },
    cancel() {
      operation?.abort();
    },
    dispose() {
      disposed = true;
      operation?.abort();
      listeners.clear();
    },
  };
}
export type GithubRepositoryPicker = ReturnType<
  typeof createGithubRepositoryPicker
>;
