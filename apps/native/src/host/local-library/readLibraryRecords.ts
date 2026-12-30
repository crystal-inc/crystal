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
    while (records.length < count) {
      const index = records.length;
      let target: Uint8Array | null = null,
        offset = 0;
      do {
        signal?.throwIfAborted();
        const group = offset === 0 && index + 1 < count;
        const part = await io(group ? 'load_group' : 'load_part', {
          loadId,
          recordIndex: String(index),
          offset: String(offset),
        });
        // A single reply can now finish the load. Cancellation may have
        // arrived while the request was in flight.
        signal?.throwIfAborted();
        if (part.header.kind === 'group') {
          if (!group) throw new Error('INVALID_LIBRARY_LOAD');
          appendGroup(records, part, count - index);
          break;
        }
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
      if (target) records.push(target);
    }
    return records;
  } finally {
    await io('load_end', { loadId });
  }
}

// The transport groups complete records only. Give each update its own
// buffer as before, so consuming or transferring one cannot detach the rest.
function appendGroup(
  records: Uint8Array[],
  part: Part,
  remaining: number,
): void {
  const lengths = part.header.lengths;
  if (
    !Array.isArray(lengths) ||
    lengths.length < 2 ||
    lengths.length > Math.min(remaining, 512) ||
    part.body.length > 256 * 1024
  )
    throw new Error('INVALID_LIBRARY_LOAD');
  let offset = 0;
  for (const length of lengths) {
    if (
      !Number.isSafeInteger(length) ||
      length <= 0 ||
      length > part.body.length - offset
    )
      throw new Error('INVALID_LIBRARY_LOAD');
    records.push(part.body.slice(offset, offset + length));
    offset += length;
  }
  if (offset !== part.body.length) throw new Error('INVALID_LIBRARY_LOAD');
}
