import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useAuthActions } from '@/features/auth/mutations/useAuthActions';
import { env } from '@/env';
import { readNativeDownloads } from './nativeDownloads';
export function LocalHostUnavailable() {
  const { signOut } = useAuthActions();
  const [downloads, setDownloads] =
      useState<ReturnType<typeof readNativeDownloads>>(),
    [failed, setFailed] = useState(false);
  useMountEffect(() => {
    const controller = new AbortController();
    void fetch(`${env.VITE_API_URL}/app-updates/manifest`, {
      signal: controller.signal,
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok) throw Error('Published installer unavailable');
        return response.status === 204
          ? []
          : readNativeDownloads(await response.json());
      })
      .then(
        (value) => {
          if (!controller.signal.aborted) setDownloads(value);
        },
        () => {
          if (!controller.signal.aborted) setFailed(true);
        },
      );
    return () => controller.abort();
  });
  return (
    <main className='mx-auto flex max-w-lg flex-col gap-4 p-6'>
      <h1 className='text-title'>Open your local files in Crystal for Mac</h1>
      <p>Local files require the macOS app.</p>
      <p>Sign in there with this account to create files stored on your Mac.</p>
      {downloads?.map((download) => (
        <a
          key={download.architecture}
          href={download.url}
          className='text-accent underline'
        >
          Download for {download.label}
        </a>
      ))}
      {failed || downloads?.length === 0 ? (
        <p role='status'>
          The macOS download is not available yet. Your account is ready; try
          again when the release is available.
        </p>
      ) : downloads === undefined ? (
        <p role='status'>Finding the macOS download…</p>
      ) : null}
      <Button onClick={() => void signOut()}>Sign out</Button>
    </main>
  );
}
