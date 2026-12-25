import { useState } from 'react';
import { getClientHost } from '@/platform';
import { useNavigation } from '@/navigation/RouterProvider';
import { SidebarNotice } from '@/shared/app-shell/sidebar/SidebarNotice';
import { SidebarRow } from '@/shared/app-shell/sidebar/SidebarRow';
import { Computer } from '@repo/ui-kit/icons';
import { useProductRuntimeContext } from './ProductAccessProvider';

/** The sidebar's way from the cloud to the files kept on this device. */
export function LocalLibraryEntry() {
  const host = getClientHost().localLibrary;
  const context = useProductRuntimeContext();
  const { captureNavigation } = useNavigation();
  const [error, setError] = useState(false);
  if (!host) return null;
  return (
    <>
      <SidebarRow
        icon={Computer}
        label='On this device'
        onClick={() => {
          const navigate = captureNavigation();
          setError(false);
          const accountId =
            context.kind === 'online'
              ? context.access.userId
              : context.accountId;
          void host.open(accountId).then(
            async (library) => {
              const libraryId = library.libraryId;
              await library.close();
              navigate({ screen: 'dashboard', libraryId });
            },
            () => setError(true),
          );
        }}
      />
      {error ? (
        <SidebarNotice role='alert'>
          Could not open the local library.
        </SidebarNotice>
      ) : null}
    </>
  );
}
