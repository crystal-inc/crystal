import type {
  CodeProject,
  LocalGithubAccount,
  LocalGithubRepository,
  RepositoryAuthorization,
  RepositorySource,
  RepositoryToolProgress,
  RepositoryToolsStatus,
} from '@repo/api-contracts';

/** Device-owned tools and credentials. No token is returned to the product. */
export interface RepositoryHost {
  status(
    signal: AbortSignal,
  ): Promise<{
    tools: RepositoryToolsStatus;
    account: LocalGithubAccount | null;
  }>;
  connect(
    callbacks: {
      onProgress(progress: RepositoryToolProgress): void;
      onAuthorization(authorization: RepositoryAuthorization): void;
    },
    signal: AbortSignal,
  ): Promise<LocalGithubAccount>;
  repositories(
    signal: AbortSignal,
  ): Promise<{
    account: LocalGithubAccount;
    repositories: readonly LocalGithubRepository[];
  }>;
  clone(
    workspaceId: string,
    source: RepositorySource,
    onProgress: (progress: RepositoryToolProgress) => void,
    signal: AbortSignal,
    add?: true,
  ): Promise<CodeProject>;
}
