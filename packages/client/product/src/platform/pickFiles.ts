import type { PickFilesRequest, PickFilesResult } from './ClientHost';
import { getClientHost } from './clientHostRegistry';

let pickerPending = false;

export async function pickFiles(
  request: PickFilesRequest,
): Promise<PickFilesResult> {
  if (pickerPending) {
    return { status: 'failed', code: 'busy', retryable: true };
  }

  pickerPending = true;
  try {
    return await getClientHost().files.pickFiles(request);
  } catch (error) {
    console.error('File selection failed', error);
    return { status: 'failed', code: 'system', retryable: true };
  } finally {
    pickerPending = false;
  }
}
