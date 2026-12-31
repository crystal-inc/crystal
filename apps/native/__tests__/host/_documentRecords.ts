/** Reads a `local_agent_document_open` body as the shell does. */
export function readDocumentRecords(body: Uint8Array) {
  const length = new DataView(body.buffer, body.byteOffset).getUint32(0, true);
  const { records: sizes, ...head } = JSON.parse(
    new TextDecoder().decode(body.subarray(4, 4 + length)),
  ) as {
    documentId: string;
    libraryId?: string;
    unused?: true;
    records: number[];
  };
  let offset = 4 + length;
  const records = sizes.map((size) =>
    body.slice(offset, (offset += size)),
  );
  if (offset !== body.byteLength) throw new Error('INVALID_DOCUMENT_RECORDS');
  return { ...head, records };
}
