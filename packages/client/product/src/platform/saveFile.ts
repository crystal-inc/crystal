import { notify } from '@repo/ui-kit/feedback/notify';
import { getClientHost } from './clientHostRegistry';
import type { SaveResult } from './ClientHost';

export async function saveFile(
  data: Blob | Uint8Array | string,
  filename: string,
  mimeType = 'application/octet-stream',
): Promise<SaveResult> {
  try {
    const result = await getClientHost().files.save(data, filename, mimeType);
    if (result === 'failed') notifySaveFailed(filename);
    return result;
  } catch (error) {
    console.error('saveFile: save failed', error);
    notifySaveFailed(filename);
    return 'failed';
  }
}

function notifySaveFailed(filename: string): void {
  notify(`Couldn't save ${filename}`, { severity: 'error' });
}
