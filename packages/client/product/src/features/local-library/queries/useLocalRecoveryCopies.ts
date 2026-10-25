import { useQuery } from '@tanstack/react-query';
import type { LocalLibraryHost } from '@/platform';
import type { WorkspaceOrigin } from '@repo/workspace';
export function useLocalRecoveryCopies(
  origin: Extract<WorkspaceOrigin, { kind: 'local' }>,
  recovery: NonNullable<LocalLibraryHost['recovery']>,
) {
  return useQuery({
    queryKey: ['local-library-recovery', origin.accountId, origin.libraryId],
    queryFn: () => recovery.listCopies(origin.accountId, origin.libraryId),
    networkMode: 'always',
    retry: false,
    staleTime: 0,
  });
}
