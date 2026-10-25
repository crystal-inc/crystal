import { useState } from 'react';
import { getClientHost } from '@/platform';
import { useNavigation } from '@/navigation/RouterProvider';
import { useProductRuntimeContext } from './ProductAccessProvider';
export function LocalLibraryEntry() {
  const host = getClientHost().localLibrary;
  const context = useProductRuntimeContext();
  const { captureNavigation } = useNavigation();
  const [error, setError] = useState(false);
  if (!host) return null;
  return (
    <>
      <button
        type='button'
        className='px-2 py-2 text-left text-label'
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
      >
        On this device
      </button>
      {error ? <p role='alert'>Could not open the local library.</p> : null}
    </>
  );
}
