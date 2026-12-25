import { useQuery } from '@tanstack/react-query';
import { getClientHost } from '@/platform';

/** Whether this device has the service that opens code projects, and it runs. */
export function useCodeOpenAvailable(): boolean {
  const service = getClientHost().codeOpen;
  const { data } = useQuery({
    queryKey: ['code-open', 'available'],
    queryFn: async ({ signal }) => !!(await service?.status(signal)),
    enabled: !!service,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return data ?? false;
}
