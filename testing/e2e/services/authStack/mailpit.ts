/**
 * Reads the auth stack's mail through Mailpit's HTTP API: the E2E account is confirmed through
 * the link the server actually mailed, never through a token read from the database or a
 * server-side shortcut.
 *
 * Shapes are those a real Mailpit v1.31.0 (`axllent/mailpit:latest` at the time of writing)
 * returned: `GET /api/v1/messages` → `{ messages: [{ ID, To: [{ Address }], Subject }] }`,
 * newest first; `GET /api/v1/message/{ID}` → `{ Text, HTML, … }`.
 */

const POLL_INTERVAL_MS = 250;

// Whitespace, quotes and angle brackets end a URL in both plain text and an href.
const URL_PATTERN = /https?:\/\/[^\s<>"']+/g;

/**
 * The `token` of the ONE link in `text` that points at `confirmPagePath`, or null. Two such
 * links with different tokens is null as well: picking one would be a guess, and a guess that picks the wrong token
 * fails later as a baffling "invalid token" instead of here.
 */
export function confirmTokenFromMessage(
  text: string,
  confirmPagePath: string,
): string | null {
  const confirmLinks: URL[] = [];
  for (const [candidate] of text.matchAll(URL_PATTERN)) {
    let url: URL;
    try {
      url = new URL(candidate);
    } catch {
      continue;
    }
    if (url.pathname === confirmPagePath) {
      confirmLinks.push(url);
    }
  }
  // The mail repeats its one link (the button, then "paste this link"), so the
  // same token seen twice is still one link; two DIFFERENT tokens is a guess.
  const tokens = new Set(
    confirmLinks.map((link) => link.searchParams.get('token') ?? ''),
  );
  if (tokens.size !== 1) {
    return null;
  }
  const [token] = tokens;
  return token === undefined || token === '' ? null : token;
}

interface MailpitSummary {
  readonly ID: string;
  readonly To: readonly { readonly Address: string }[] | null;
  readonly Subject: string;
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(5_000) });
  if (!response.ok) {
    throw new Error(`Mailpit ${url} answered HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

/**
 * Polls until a message to `to` whose subject contains `subjectIncludes` has arrived, and
 * returns its plain-text body. Mail delivery is asynchronous (the server answers the request
 * before the SMTP hand-off is observable), so a single read would race it.
 */
export async function waitForMessageTo(
  input: Readonly<{
    mailpitApiOrigin: string;
    to: string;
    subjectIncludes: string;
    timeoutMs: number;
    excludeIds?: readonly string[];
  }>,
): Promise<Readonly<{ text: string }>> {
  const { mailpitApiOrigin, to, subjectIncludes, timeoutMs } = input;
  const recipient = to.toLowerCase();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { messages } = await getJson<{ messages: readonly MailpitSummary[] }>(
      `${mailpitApiOrigin}/api/v1/messages`,
    );
    const match = messages.find(
      (message) =>
        !(input.excludeIds ?? []).includes(message.ID) &&
        message.Subject.includes(subjectIncludes) &&
        (message.To ?? []).some(
          ({ Address }) => Address.toLowerCase() === recipient,
        ),
    );
    if (match !== undefined) {
      const message = await getJson<{ Text: string }>(
        `${mailpitApiOrigin}/api/v1/message/${encodeURIComponent(match.ID)}`,
      );
      return { text: message.Text };
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `No mail to ${to} with a subject containing ${JSON.stringify(subjectIncludes)} arrived in Mailpit within ${timeoutMs}ms`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

/** Exactly one delivered link to the requested application route, never guessed tokens. */
export function messageLinkForPath(text: string, path: string): URL {
  const links = Array.from(
    text.matchAll(URL_PATTERN),
    ([value]) => new URL(value),
  ).filter((url) => url.pathname === path);
  if (links.length !== 1)
    throw new Error(
      `Expected one delivered ${path} link, found ${links.length}`,
    );
  return links[0]!;
}

export async function messageIdsTo(
  mailpitApiOrigin: string,
  to: string,
): Promise<readonly string[]> {
  const { messages } = await getJson<{ messages: readonly MailpitSummary[] }>(
    `${mailpitApiOrigin}/api/v1/messages`,
  );
  return messages
    .filter((message) =>
      (message.To ?? []).some(
        ({ Address }) => Address.toLowerCase() === to.toLowerCase(),
      ),
    )
    .map((message) => message.ID);
}
