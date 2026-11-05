import {
  RepositoryErrorCodeSchema,
  type RepositoryErrorCode,
} from '@repo/api-contracts';

export function repositoryErrorCode(
  error: unknown,
): RepositoryErrorCode | null {
  const parsed = RepositoryErrorCodeSchema.safeParse(
    error instanceof Error ? error.message : error,
  );
  return parsed.success ? parsed.data : null;
}
export function githubErrorMessage(error: unknown): string {
  switch (repositoryErrorCode(error)) {
    case 'REPOSITORY_AUTH_REQUIRED':
      return 'Connect GitHub to access your repositories.';
    case 'REPOSITORY_ACCOUNT_CHANGED':
      return 'The GitHub account changed. Connect the account you want to use.';
    case 'REPOSITORY_AUTH_TIMEOUT':
      return 'This connection attempt expired. Connect GitHub again.';
    case 'REPOSITORY_AUTH_FAILED':
      return 'GitHub couldn’t complete the connection. Try again.';
    case 'REPOSITORY_ACCESS_DENIED':
      return 'This account can’t access the repository. Check access or choose another project.';
    case 'REPOSITORY_CANCELLED':
      return 'The operation was cancelled.';
    case 'REPOSITORY_RATE_LIMITED':
      return 'GitHub is receiving too many requests. Try again shortly.';
    case 'REPOSITORY_INVALID_SOURCE':
      return 'Enter a valid HTTPS or SSH repository URL.';
    case 'REPOSITORY_TOOL_FAILED':
      return 'The required tools couldn’t be prepared. Check your connection and try again.';
    case 'REPOSITORY_CLONE_FAILED':
      return 'The repository couldn’t be downloaded. Check this computer’s Git access and try again.';
    case 'REPOSITORY_UNAVAILABLE':
      return 'Open the desktop app to connect a repository.';
    default:
      return 'The request couldn’t be completed. Check your connection and try again.';
  }
}
