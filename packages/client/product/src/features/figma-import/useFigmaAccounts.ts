import { useDesignConnection } from '@/features/design-connections/queries/useDesignConnection';

/** The account's connection to Figma, and whether the server can make one at all. */
export function useFigmaAccounts() {
  const connection = useDesignConnection('figma');
  return {
    connection,
    // Only once the server says so: most have no Figma set up, and the row would come and go.
    available:
      connection.state === 'connected' || connection.state === 'disconnected',
  };
}
