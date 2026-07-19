import { notify } from '@repo/ui-kit/feedback/notify';
import { getClientHost } from './clientHostRegistry';
import type { SaveResult } from './ClientHost';

export async function saveFile(
  data: Blob | Uint8Array | string,
  filename: string,
  mimeType = 'application/octet-stream',
): Promise<SaveResult> {
  try {
    return await getClientHost().files.save(data, filename, mimeType);
  } catch (error) {
    console.error('saveFile: save failed', error);
    notify(`Couldn't save ${filename}`, { error: true });
    return 'failed';
  }
}
