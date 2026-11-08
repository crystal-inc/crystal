import { sha256Async } from '@repo/shared';
import {
  decodeAuthorHeader,
  REALTIME_AUTHOR_HEADER,
  RealtimeAuthorSchema,
  type RealtimeAuthor,
} from '@repo/api-contracts';
import { z } from 'zod';
import type { AuthorizedFetch } from '@/features/auth/authorizedFetch';
import { MAX_DOCUMENT_BYTES_CEILING } from './documentByteCeiling';
import { parseRetryAfter } from '@/shared/sync/retryAfter';

const MAX_PAGE_ITEMS = 64;
const MAX_PAGE_INLINE_BYTES = 4 * 1024 * 1024;
const MAX_UPDATE_BYTES = MAX_DOCUMENT_BYTES_CEILING;

/** Server body code for a stored row or snapshot that failed its integrity check. */
export const DOCUMENT_UPDATE_INTEGRITY = 'DOCUMENT_UPDATE_INTEGRITY';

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
    /** Absent from an older server, and on a binary row whose header carries it instead. */
    author: RealtimeAuthorSchema.optional(),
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
  /** Who wrote the row; absent means a user author. */
  author?: RealtimeAuthor;
}>;

type VerifiedRow = Readonly<{ bytes: Uint8Array; author?: RealtimeAuthor }>;

export type ReadCanonicalUpdatesInput = Readonly<{
  /** Realtime or HTTP endpoint; only its origin is used. */
  endpoint: string;
  documentId: string;
  generation: number;
  afterSeq: number;
  targetSeq: number;
  fetch: AuthorizedFetch;
  signal: AbortSignal;
  /** Clock for HTTP-date `Retry-After` values; defaults to `Date.now`. */
  now?: () => number;
}>;

/** An authenticated read the server refused; the caller maps it to recovery. */
export class CanonicalUpdateHttpError extends Error {
  readonly status: number;
  readonly code: string | null;
  /** The server's clamped `Retry-After`, or `null` when absent or unreadable. */
  readonly retryAfterMs: number | null;

  constructor(
    status: number,
    code: string | null,
    retryAfterMs: number | null = null,
  ) {
    super(`DOCUMENT_REPLAY_HTTP_${status}`);
    this.name = 'CanonicalUpdateHttpError';
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

/** A Fetch network or body-stream failure; the only transport error class. */
export class CanonicalUpdateTransportError extends Error {
  readonly phase: 'request' | 'body';

  constructor(phase: 'request' | 'body', cause: unknown) {
    super(`DOCUMENT_REPLAY_TRANSPORT_${phase.toUpperCase()}`, { cause });
    this.name = 'CanonicalUpdateTransportError';
    this.phase = phase;
  }
}

/**
 * Runs one Fetch I/O call. Only its `TypeError` is a network failure; a
 * cancellation or any other error (a `RangeError` included) passes through.
 */
export async function transport<T>(
  signal: AbortSignal,
  phase: 'request' | 'body',
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (signal.aborted) throw error;
    if (error instanceof TypeError)
      throw new CanonicalUpdateTransportError(phase, error);
    throw error;
  }
}

/** Bytes or metadata that disagree with the canonical log; never retried. */
export class CanonicalUpdateIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CanonicalUpdateIntegrityError';
  }
}

/** The server refused to serve its own stored document because it failed an integrity check. */
export class CanonicalDocumentIntegrityError extends CanonicalUpdateIntegrityError {
  constructor() {
    super(DOCUMENT_UPDATE_INTEGRITY);
    this.name = 'CanonicalDocumentIntegrityError';
  }
}

/** The error code a refused document read names in its JSON body, if any. */
export async function readDocumentErrorCode(
  response: Response,
): Promise<string | null> {
  try {
    const body = (await response.json()) as unknown;
    if (body && typeof body === 'object' && 'error' in body)
      return typeof body.error === 'string' ? body.error : null;
  } catch {
    // An unreadable body names no code.
  }
  return null;
}

/** The page's head is still behind the advertised target; retry later. */
export class CanonicalUpdateLaggingError extends Error {
  constructor() {
    super('DOCUMENT_REPLAY_HEAD_LAGGING');
    this.name = 'CanonicalUpdateLaggingError';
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
  const response = await transport(input.signal, 'request', () =>
    input.fetch(url.toString(), {
      cache: 'no-store',
      redirect: 'error',
      signal: input.signal,
    }),
  );
  if (response.ok) return response;
  const retryAfterMs = parseRetryAfter(
    response.headers.get('retry-after'),
    (input.now ?? Date.now)(),
  );
  const code = await readDocumentErrorCode(response);
  // The server found its own stored row corrupt; retrying cannot help.
  if (code === DOCUMENT_UPDATE_INTEGRITY)
    throw new CanonicalDocumentIntegrityError();
  throw new CanonicalUpdateHttpError(response.status, code, retryAfterMs);
}

async function verifyBytes(
  item: ReplayItem,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array> {
  if (bytes.byteLength !== item.byteLength)
    throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_LENGTH_MISMATCH');
  if (`sha256:${await sha256Async(bytes)}` !== item.updateHash)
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
  // A failed body read is transient; a 2xx body that is not a valid page is not.
  const body = await transport(input.signal, 'body', () => response.text());
  let parsed: ReturnType<typeof replayPageSchema.safeParse>;
  try {
    parsed = replayPageSchema.safeParse(JSON.parse(body));
  } catch {
    throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_PAGE_INVALID');
  }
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
  if (page.items.length === 0) {
    if (page.headSeq > cursor)
      throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_NO_PROGRESS');
    throw new CanonicalUpdateLaggingError();
  }
  page.items.forEach((item, index) => {
    if (item.serverSeq !== cursor + 1 + index || item.serverSeq > page.headSeq)
      throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_SEQUENCE_GAP');
    if (
      item.serverSeq === page.headSeq &&
      item.stateHash !== page.headStateHash
    )
      throw new CanonicalUpdateIntegrityError(
        'DOCUMENT_REPLAY_HEAD_HASH_MISMATCH',
      );
  });
  if (page.nextSeq !== page.items.at(-1)!.serverSeq)
    throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_CURSOR_INVALID');
  return page;
}

async function fetchVerifiedBinaryUpdate(
  input: ReadCanonicalUpdatesInput,
  item: ReplayItem,
): Promise<VerifiedRow> {
  const url = documentUrl(input, `/${item.serverSeq}`);
  url.searchParams.set('generation', String(input.generation));
  const response = await request(input, url);
  const declared = response.headers.get('content-length');
  if (declared !== null && Number(declared) !== item.byteLength)
    throw new CanonicalUpdateIntegrityError('DOCUMENT_REPLAY_LENGTH_MISMATCH');
  const buffer = await transport(input.signal, 'body', () =>
    response.arrayBuffer(),
  );
  const header = response.headers.get(REALTIME_AUTHOR_HEADER);
  return {
    bytes: await verifyBytes(item, new Uint8Array(buffer)),
    // The page item's author wins; the row's header is the fallback.
    author:
      item.author ?? (header === null ? undefined : decodeAuthorHeader(header)),
  };
}

async function decodeAndVerifyInlineUpdate(
  item: ReplayItem & { update: string },
): Promise<Uint8Array> {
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
    for (const item of page.items) {
      const row: VerifiedRow =
        item.update === null
          ? await fetchVerifiedBinaryUpdate(input, item)
          : {
              bytes: await decodeAndVerifyInlineUpdate({
                ...item,
                update: item.update,
              }),
              author: item.author,
            };
      input.signal.throwIfAborted();
      yield {
        generation: item.generation,
        serverSeq: item.serverSeq,
        updateId: item.updateId,
        update: row.bytes,
        updateHash: item.updateHash,
        stateHash: item.stateHash,
        ...(row.author === undefined ? {} : { author: row.author }),
      };
      cursor = item.serverSeq;
    }
  }
}
