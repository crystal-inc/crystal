import { useState } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
export function LocalLibraryLocation({
  reveal,
}: {
  reveal: () => Promise<void>;
}) {
  const [error, setError] = useState(false);
  return (
    <>
      <Button
        onClick={() =>
          void reveal().then(
            () => setError(false),
            () => setError(true),
          )
        }
      >
        Show library in Finder
      </Button>
      {error ? (
        <p role='alert'>The library location could not be opened.</p>
      ) : null}
    </>
  );
}
