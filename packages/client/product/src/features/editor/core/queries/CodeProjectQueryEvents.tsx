import { useQueryClient } from '@tanstack/react-query';
import { useMountEffect } from '@repo/shared/react';
import { getClientHost } from '@/platform';
import { connectCodeProjectQueries } from './codeProjectQueries';

/** Project metadata follows native mutations for the lifetime of the app query client. */
export function CodeProjectQueryEvents() {
  const client = useQueryClient();
  useMountEffect(() =>
    connectCodeProjectQueries(client, getClientHost().localAi),
  );
  return null;
}
