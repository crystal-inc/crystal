/** What the shell reads before the records: whose they are, and where each one ends. */
interface DocumentRecordsHead {
  documentId: string;
  libraryId?: string;
  unused?: true;
}

const LENGTH_BYTES = 4;

/**
 * One raw request body for `local_agent_document_open`:
 * `[u32 LE head length][head JSON][record][record]…`. The shell writes the
 * helper's text frame from it, so a document of any size costs the window one
 * copy of its bytes and no text.
 */
export function encodeDocumentRecords(
  head: DocumentRecordsHead,
  records: readonly Uint8Array[],
): Uint8Array {
  const text = new TextEncoder().encode(
    JSON.stringify({
      ...head,
      records: records.map((record) => record.byteLength),
    }),
  );
  const body = new Uint8Array(
    records.reduce(
      (bytes, record) => bytes + record.byteLength,
      LENGTH_BYTES + text.byteLength,
    ),
  );
  new DataView(body.buffer).setUint32(0, text.byteLength, true);
  body.set(text, LENGTH_BYTES);
  let offset = LENGTH_BYTES + text.byteLength;
  for (const record of records) {
    body.set(record, offset);
    offset += record.byteLength;
  }
  return body;
}
