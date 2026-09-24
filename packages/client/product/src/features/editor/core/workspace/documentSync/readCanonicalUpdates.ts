import { sha256 } from '@repo/shared';
import { z } from 'zod';

const MAX_PAGE_ITEMS = 64;
const MAX_PAGE_INLINE_BYTES = 4 * 1024 * 1024;
const MAX_UPDATE_BYTES = 128 * 1024 * 1024;

const digestSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const sequenceSchema = z.number().int().nonnegative().safe();

const replayItemSchema = z
  .object({
    serverSeq: sequenceSchema,
    generation: sequenceSchema,
    updateId: z
      .string()
      .regex(/^[A-Za-z0-9_-][A-Za-z0-9._:-]{0,511}$/)
      .nullable(),
    updateHash: digestSchema,
    stateHash: digestSchema,
    byteLength: z.number().int().nonnegative().max(MAX_UPDATE_BYTES),
    update: z
      .string()
      .max(4 * Math.ceil(MAX_PAGE_INLINE_BYTES / 3))
      .nullable(),
  })
  .strict();

const replayPageSchema = z
  .object({
    documentId: z.string(),
    generation: sequenceSchema,
    headSeq: sequenceSchema,
    headStateHash: digestSchema,
    items: z.array(replayItemSchema).max(MAX_PAGE_ITEMS),
    nextSeq: sequenceSchema,
    hasMore: z.boolean(),
  })
  .strict();

type ReplayPage = z.infer<typeof replayPageSchema>;
type ReplayItem = ReplayPage['items'][number];

export type CanonicalUpdate = Readonly<{
  generation: number;
  serverSeq: number;
  updateId: string | null;
  update: Uint8Array;
  updateHash: string;
  stateHash: string;
}>;

export type ReadCanonicalUpdatesInput = Readonly<{
  /** Realtime or HTTP endpoint; only its origin is used. */
  endpoint: string;
  documentId: string;
  generation: number;
  afterSeq: number;
  targetSeq: number;
  fetch: typeof globalThis.fetch;
  signal: AbortSignal;
}>;

/** An authenticated read the server refused; the caller maps it to recovery. */
export class CanonicalUpdateHttpError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(status: number, code: string | null) {
    super(`DOCUMENT_REPLAY_HTTP_${status}`);
    this.name = 'CanonicalUpdateHttpError';
    this.status = status;
    this.code = code;
  }
}

/** Bytes or metadata that disagree with the canonical log; never retried. */
export class CanonicalUpdateIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CanonicalUpdateIntegrityError';
  }
}

/** The same-origin HTTP base for a realtime endpoint. */
export function documentHttpOrigin(endpoint: string): URL {
  const url = new URL(endpoint);
  if (url.protocol === 'wss:') url.protocol = 'https:';
  else if (url.protocol === 'ws:') url.protocol = 'http:';
  return new URL(url.origin);
}

function documentUrl(input: ReadCanonicalUpdatesInput, path: string): URL {
  const origin = documentHttpOrigin(input.endpoint);
  const url = new URL(
    `/rpc/documents/${encodeURIComponent(input.documentId)}/updates${path}`,
    origin,
  );
  if (url.origin !== origin.origin)
    throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_URL_INVALID');
  return url;
}

async function request(
  input: ReadCanonicalUpdatesInput,
  url: URL,
): Promise<Response> {
  const response = await input.fetch(url.toString(), {
    credentials: 'include',
    cache: 'no-store',
    redirect: 'error',
    signal: input.signal,
  });
  if (response.ok) return response;
  let code: string | null = null;
  try {
    const body = (await response.json()) as unknown;
    if (body && typeof body === 'object' && 'error' in body)
      code = typeof body.error === 'string' ? body.error : null;
  } catch {
    code = null;
  }
  throw new CanonicalUpdateHttpError(response.status, code);
}

function hashBytes(bytes: Uint8Array): string {
  return `sha256:${sha256(bytes)}`;
}

function verifyBytes(item: ReplayItem, bytes: Uint8Array): Uint8Array {
  if (bytes.byteLength !== item.byteLength)
    throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_LENGTH_MISMATCH');
  if (hashBytes(bytes) !== item.updateHash)
    throw new CanonicalUpdateIntegrityError(
      'DOCUMENT_REPLAY_UPDATE_HASH_MISMATCH',
    );
  return bytes;
}

async function fetchValidatedPage(
  input: ReadCanonicalUpdatesInput,
  cursor: number,
): Promise<ReplayPage> {
  const url = documentUrl(input, '');
  url.searchParams.set('generation', String(input.generation));
  url.searchParams.set('afterSeq', String(cursor));
  const response = await request(input, url);
  const parsed = replayPageSchema.safeParse(await response.json());
  if (!parsed.success)
    throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_PAGE_INVALID');
  const page = parsed.data;
  if (
    page.documentId !== input.documentId ||
    page.generation !== input.generation ||
    page.items.some((item) => item.generation !== input.generation)
  )
    throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_FENCE_MISMATCH');
  const inlineBytes = page.items.reduce(
    (total, item) => total + (item.update === null ? 0 : item.byteLength),
    0,
  );
  if (inlineBytes > MAX_PAGE_INLINE_BYTES)
    throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_PAGE_TOO_LARGE');
  return page;
}

async function fetchVerifiedBinaryUpdate(
  input: ReadCanonicalUpdatesInput,
  item: ReplayItem,
): Promise<Uint8Array> {
  const url = documentUrl(input, `/${item.serverSeq}`);
  url.searchParams.set('generation', String(input.generation));
  const response = await request(input, url);
  const declared = response.headers.get('content-length');
  if (declared !== null && Number(declared) !== item.byteLength)
    throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_LENGTH_MISMATCH');
  return verifyBytes(item, new Uint8Array(await response.arrayBuffer()));
}

function decodeAndVerifyInlineUpdate(item: ReplayItem & { update: string }) {
  let binary: string;
  try {
    binary = atob(item.update);
  } catch {
    throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_BASE64_INVALID');
  }
  if (binary.length !== item.byteLength)
    throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_LENGTH_MISMATCH');
  return verifyBytes(
    item,
    Uint8Array.from(binary, (character) => character.charCodeAt(0)),
  );
}

/** Verified canonical rows `afterSeq + 1 ..`, in order, until `targetSeq` is reached. */
export async function* readCanonicalUpdates(
  input: ReadCanonicalUpdatesInput,
): AsyncGenerator<CanonicalUpdate> {
  let cursor = input.afterSeq;
  while (cursor < input.targetSeq) {
    input.signal.throwIfAborted();
    const page = await fetchValidatedPage(input, cursor);
    if (page.items.length === 0 || page.nextSeq <= cursor)
      throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_NO_PROGRESS');
    for (const item of page.items) {
      if (item.serverSeq !== cursor + 1)
        throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_SEQUENCE_GAP');
      const update =
        item.update === null
          ? await fetchVerifiedBinaryUpdate(input, item)
          : decodeAndVerifyInlineUpdate({ ...item, update: item.update });
      input.signal.throwIfAborted();
      yield Object.freeze({
        generation: item.generation,
        serverSeq: item.serverSeq,
        updateId: item.updateId,
        update,
        updateHash: item.updateHash,
        stateHash: item.stateHash,
      });
      cursor = item.serverSeq;
    }
    if (page.nextSeq !== cursor)
      throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_CURSOR_INVALID');
  }
}
