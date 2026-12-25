import { useQuery } from '@tanstack/react-query';
import { getClientHost } from '@/platform';
import { codeOpenAvailable } from '../codeOpenService';

/**
 * Whether the local code project service can be used here. Only a platform that works with code
 * projects on this device asks; elsewhere the port belongs to the visitor's own machine.
 */
export function useCodeOpenAvailable(): boolean {
  const { data } = useQuery({
    queryKey: ['code-open', 'available'],
    queryFn: ({ signal }) => codeOpenAvailable(signal),
    enabled: !!getClientHost().localAi?.codeProject,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return data ?? false;
}
