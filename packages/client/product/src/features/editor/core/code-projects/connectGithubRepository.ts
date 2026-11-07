import type { RepositorySource } from '@repo/api-contracts';
import type { WorkspaceDoc } from '@repo/workspace';
import type { QueryClient } from '@tanstack/react-query';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import {
  githubErrorMessage,
  repositoryErrorCode,
} from '@/features/github/core/githubErrors';
import { createGithubRepositoryQueries } from '@/features/github/queries/githubRepositoryQueries';
import type { RepositoryHost } from '@/platform/RepositoryHost';
import { getCurrentDoc, subscribeCurrentDoc } from '../engine/currentDoc';
import {
  assertWorkspaceCanEdit,
  getWorkspaceEditAuthority,
} from '../workspace/workspaceEditAuthority';

/** Connect the card's exact target, using the device's GitHub account when available. */
export async function connectGithubRepository({
  document,
  authentication,
  client,
  host,
  repositoryUrl,
  signal,
}: {
  document: WorkspaceDoc;
  authentication: BrowserAuthSession;
  client: QueryClient;
  host: RepositoryHost;
  repositoryUrl: string;
  signal: AbortSignal;
}) {
  const snapshot = authentication.getSnapshot();
  if (snapshot.status !== 'authenticated')
    throw new Error('Sign in to Crystal to connect a repository.');
  const principal = snapshot.principal;
  const controller = new AbortController();
  const active = AbortSignal.any([signal, controller.signal]);
  const retire = () => {
    const current = authentication.getSnapshot();
    if (
      getCurrentDoc() !== document ||
      current.status !== 'authenticated' ||
      current.principal.userId !== principal.userId ||
      current.principal.sessionId !== principal.sessionId
    )
      controller.abort();
  };
  const stopDocument = subscribeCurrentDoc(retire);
  const stopAuth = authentication.subscribe(retire);
  const authority = getWorkspaceEditAuthority(document);
  const stopAuthority = authority?.subscribe(() => {
    if (authority.getSnapshot().status !== 'edit') controller.abort();
  });
  try {
    retire();
    active.throwIfAborted();
    assertWorkspaceCanEdit(document);
    const reads = createGithubRepositoryQueries(client, host, [
      principal.userId,
      principal.sessionId,
    ]);
    const target = new URL(repositoryUrl).pathname
      .slice(1)
      .replace(/\/$/, '')
      .replace(/\.git$/, '');
    const clone = (source: RepositorySource) => {
      retire();
      active.throwIfAborted();
      assertWorkspaceCanEdit(document);
      return host.clone(document.id, source, () => {}, active);
    };
    let imported;
    try {
      const { account } = await reads.status(active);
      if (account) {
        const { repositories } = await reads.repositories(account.id, active);
        const repository = repositories.find(
          ({ fullName }) => fullName.toLowerCase() === target.toLowerCase(),
        );
        if (repository) {
          imported = await clone({
            kind: 'github',
            accountId: account.id,
            repositoryId: repository.id,
            owner: repository.owner,
            name: repository.name,
          });
        }
      }
    } catch (error) {
      // GitHub discovery and credential lookup can fail before Git has tried the exact URL.
      const code = repositoryErrorCode(error);
      if (
        code !== 'REPOSITORY_PROVIDER_UNAVAILABLE' &&
        code !== 'REPOSITORY_RATE_LIMITED' &&
        code !== 'REPOSITORY_AUTH_REQUIRED'
      )
        throw error;
    }
    imported ??= await clone({
      kind: 'url',
      url: `https://github.com/${target}.git`,
    });
    active.throwIfAborted();
    if (imported.workspaceId !== document.id || imported.status !== 'ready')
      throw new Error('REPOSITORY_CLONE_FAILED');
    return imported;
  } catch (error) {
    if (active.aborted)
      throw new Error('The project connection was cancelled.');
    const code = repositoryErrorCode(error);
    if (code === 'REPOSITORY_CLONE_FAILED')
      throw new Error(
        'Check the repository URL and this computer’s Git access, then try again. For a private repository, use Choose another source to connect GitHub.',
      );
    if (code) throw new Error(githubErrorMessage(error));
    throw error;
  } finally {
    stopDocument();
    stopAuth();
    stopAuthority?.();
  }
}
