import { notify } from '@repo/ui-kit/feedback/notify';
import { pickFiles, type PickedFile, type PickFilesRequest } from '@/platform';

export async function pickFilesWithFeedback(
  request: PickFilesRequest,
): Promise<readonly [PickedFile, ...PickedFile[]] | null> {
  const result = await pickFiles(request);
  if (result.status === 'cancelled') return null;
  if (result.status === 'failed') {
    notify(
      result.code === 'busy'
        ? 'Another file picker is already open.'
        : 'Could not open the file picker.',
      { severity: 'error' },
    );
    return null;
  }
  return result.files;
}
