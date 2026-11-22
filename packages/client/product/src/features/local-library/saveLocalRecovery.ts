import { getClientHost } from '@/platform';

export interface LocalRecoveryFile {
  readonly bytes: Uint8Array;
  readonly missingOverrideImages: readonly string[];
}

/** Only a written copy has missing images to report to the user. */
export async function saveLocalRecovery(
  file: LocalRecoveryFile,
  filename: string,
  mimeType: string,
): Promise<readonly string[]> {
  const result = await getClientHost().files.save(
    file.bytes,
    filename,
    mimeType,
  );
  if (result === 'failed') throw Error('Recovery copy could not be written');
  return result === 'saved' ? file.missingOverrideImages : [];
}
