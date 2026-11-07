import { useSyncExternalStore } from 'react';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
import { useOptionalEditorTabsOwner } from '../hooks/useEditorTabs';

const subscribeNone = () => () => {};
const noSession = () => null;

/** Local project metadata belongs to the signed-in account, including outside editor tabs. */
export function useCodeProjectOwnerId(): string | null {
  const auth = useOptionalAuthServices();
  const tabs = useOptionalEditorTabsOwner();
  const session = useSyncExternalStore(
    auth?.session.subscribe ?? subscribeNone,
    auth?.session.getSnapshot ?? noSession,
    auth?.session.getSnapshot ?? noSession,
  );
  return (
    tabs?.ownerId ??
    (session?.status === 'authenticated' ? session.principal.userId : null)
  );
}
