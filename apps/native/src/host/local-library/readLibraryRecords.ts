import { librarySequence, libraryString } from './localLibraryCodec';
interface Part {
  header: Readonly<Record<string, unknown>>;
  body: Uint8Array;
}
export async function readLibraryRecords(
  io: (operation: string, metadata: Record<string, unknown>) => Promise<Part>,
  loadId: string,
  count: number,
  signal?: AbortSignal,
): Promise<Uint8Array[]> {
  libraryString(loadId);
  try {
    if (!Number.isSafeInteger(count) || count < 0 || count > 1_000_001)
      throw new Error('INVALID_LIBRARY_LOAD');
    const records: Uint8Array[] = [];
    for (let index = 0; index < count; index++) {
      let target: Uint8Array | null = null,
        offset = 0;
      do {
        signal?.throwIfAborted();
        const part = await io('load_part', {
          loadId,
          recordIndex: String(index),
          offset: String(offset),
        });
        const total = Number(librarySequence(part.header.totalLength));
        if (
          !Number.isSafeInteger(total) ||
          total <= 0 ||
          total > 1_073_741_824 ||
          part.body.length === 0 ||
          (target && target.length !== total) ||
          offset + part.body.length > total
        )
          throw new Error('INVALID_LIBRARY_LOAD');
        target ??= new Uint8Array(total);
        target.set(part.body, offset);
        offset += part.body.length;
      } while (offset < target.length);
      records.push(target);
    }
    return records;
  } finally {
    await io('load_end', { loadId });
  }
}
