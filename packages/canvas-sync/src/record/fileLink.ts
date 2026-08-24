/**
 * The way BACK to the file a pairing is bound to.
 *
 * A pairing already remembers what the other side's file is CALLED and the key
 * the client identifies it by. Neither of those gets a designer back to it:
 * `fileKey` is whatever the client uses internally — for the Figma client it is
 * `figma.root.id`, which is `0:0` in every file ever made — and a name is not an
 * address. So a client that CAN say where its file lives sends a link, and this
 * is the one place that link is understood.
 *
 * ## Nothing navigates to a URL a client sent
 *
 * Two facts make that rule non-negotiable, and either alone would be enough.
 * The link arrives on a loopback socket that anything on this machine can
 * answer; and it is then written into a Crystal document, which is a
 * COLLABORATIVE artifact — so the value the panel would open is one any
 * collaborator, or any local page that got as far as pairing, could have chosen.
 * A `javascript:` or `data:` URL on a button is the whole of that attack.
 *
 * So a link is never stored or opened as sent. {@link parseFileLink} recognises
 * the PARTS — a known host, a known path root, a key of the right shape — and
 * rebuilds both URLs itself. Anything it does not recognise is `null`, and a
 * pairing with no link offers no button. Query strings and fragments are dropped
 * rather than carried: a pairing points at a FILE, and everything after the path
 * is surface with nothing behind it.
 *
 * ## Desktop first, browser second
 *
 * Both URLs are built together because the pair of them IS the answer: the
 * desktop application is the better experience and the only one that can load a
 * development build, and the browser is what works on a machine with no Figma
 * installed. Which one is TRIED first is not a choice the caller makes — see
 * {@link FileLink.desktopUrl} — and the fallback is the design rather than a
 * consolation, because a link that opens nothing is worse than a slower one.
 *
 * Opening a specific plugin, with parameters, from a URL is not something Figma
 * documents, and the community has asked for it for years. So the desktop link
 * opens the FILE and the person presses Run on the plugin, which is one click
 * fewer than they have today rather than none.
 */

/** A file this pairing can be reopened from, in both the ways worth trying. */
export interface FileLink {
  /** The destination this link belongs to — the client's declared host profile. */
  readonly target: string;
  /** The host's own key for the file, as it appears in the file's address. */
  readonly key: string;
  /**
   * Try this FIRST: the host's URL scheme, which its desktop application claims.
   *
   * First because it is the better experience and the only one that can load a
   * development build of the plugin, which is what a pairing needs at all.
   */
  readonly desktopUrl: string;
  /**
   * Try this when nothing answered the scheme above.
   *
   * A machine with no Figma installed has nothing registered for `figma://`, and
   * a hand-off that silently does nothing there is the failure this exists to
   * avoid.
   */
  readonly webUrl: string;
}

/**
 * How one destination's file addresses are shaped.
 *
 * A table rather than a branch, and keyed by the same host-profile string a
 * pairing's `target` already is, so a second design tool is a row here and no
 * edit anywhere else. A target with no row simply has no link, which is the
 * honest reading of "we do not know how to address that tool's files".
 */
interface FileAddressing {
  /** What a person calls this tool, for a surface that has to name it. */
  readonly label: string;
  /** Web hosts whose URLs name this tool's files. Matched exactly, never by suffix. */
  readonly hosts: readonly string[];
  /** Path roots that introduce a file key. Matched exactly. */
  readonly roots: readonly string[];
  /** The scheme the desktop application registers, with its colon. */
  readonly scheme: string;
  /** The canonical web host links are rebuilt onto. */
  readonly canonicalHost: string;
  /**
   * Why a pairing with this destination might hold no address at all, in one
   * sentence a designer reads.
   *
   * A row here rather than a branch at the surface, for the same reason the rest
   * of this table is: the absence is a fact about the TOOL, and a second design
   * tool should be a row rather than an edit somewhere else. The surface needs
   * it because a missing button with no explanation is the never-silent rule
   * failing — a designer cannot tell "this build cannot say" from "Crystal
   * forgot".
   */
  readonly whyUnaddressed: string;
}

/**
 * A `Map`, because `target` is a string a CLIENT chose and a collaborator's
 * stored record can carry — so it is wider than this table's own keys, and a
 * plain object indexed by it answers to `toString`, `constructor`, `valueOf` and
 * `hasOwnProperty` with an inherited function rather than with `undefined`.
 * `.hosts` on one of those is `undefined` and `.includes` then throws, which
 * this package's contract forbids: a bad value must arrive as DATA, not escape
 * as an exception through `session.receive` or through `pairings()`, which is
 * what a panel renders from.
 */
const FILE_ADDRESSING: ReadonlyMap<string, FileAddressing> = new Map(Object.entries({
  // Figma's desktop deep link is the web URL with the origin replaced by the
  // scheme — `https://www.figma.com/design/KEY/Name` becomes
  // `figma://design/KEY/Name` — which is what "Open in desktop app" produces.
  // Keeping the path root rather than picking one is deliberate: `file` and
  // `design` both address a design file, and rewriting one into the other would
  // be this package guessing about a URL space it does not own.
  figma: {
    label: 'Figma',
    hosts: ['figma.com', 'www.figma.com'],
    roots: ['file', 'design'],
    scheme: 'figma:',
    canonicalHost: 'www.figma.com',
    whyUnaddressed:
      'Figma tells a plugin which file it is in only when the plugin is a development build or private to an '
      + 'organization, so the version published to the Figma Community cannot say. Syncing is unaffected — this '
      + 'only means Crystal has no address to open.',
  },
}));

/**
 * The path root a link is BUILT on when nobody is reading one back.
 *
 * `parseFileLink` keeps whichever root it was given, because both address a
 * design file and rewriting one into the other would be guessing about a URL
 * space this package does not own. {@link buildFileLink} has no such input, so
 * it has to choose, and it chooses the one the tool itself now produces.
 */
const BUILT_ROOT: ReadonlyMap<string, string> = new Map(Object.entries({ figma: 'design' }));

/**
 * A file key, as every tool in the table above shapes one: an opaque, generous
 * run of URL-safe characters. Bounded at both ends so a path segment that is
 * plainly not a key — empty, or a kilobyte — cannot become one.
 */
const FILE_KEY = /^[A-Za-z0-9]{8,64}$/;

/**
 * The human-readable tail of a file address.
 *
 * Kept only when it is plainly a slug. It is decoration — every tool in the
 * table serves the file from the key alone — so a tail with anything surprising
 * in it is DROPPED rather than escaped: a shorter correct URL beats a longer one
 * that needed cleverness to be safe.
 *
 * `%` is deliberately NOT in the set, even though it is legal in a path. A tail
 * containing an escape is a tail whose meaning depends on who decodes it and
 * when — `%2F` is a slash to one reader and two characters to another — and the
 * cost of refusing it is a URL without a title in it, which opens the same file.
 */
const FILE_SLUG = /^[A-Za-z0-9._-]{1,120}$/;

/**
 * The row for one destination, or `null` — and never a value off a prototype.
 *
 * `target` is a string a CLIENT chose and a collaborator's stored record can
 * carry, so `FILE_ADDRESSING[target]` is reachable with `toString`,
 * `constructor`, `valueOf` or `hasOwnProperty` — every one of which resolves to
 * an inherited function rather than to `undefined`, and then `.hosts` is
 * `undefined` and `.includes` throws. This package's contract, stated in
 * `protocol/parse.ts` and in the README, is that failure is DATA: a bad value
 * must not escape as an exception through `session.receive`, or through
 * `pairings()`, which is what a panel renders from.
 *
 * A `Map` is the answer rather than an `Object.hasOwn` gate, because a gate
 * fixes the line it is written on and this table is read from two of them.
 */
function addressingFor(target: string): FileAddressing | null {
  return FILE_ADDRESSING.get(target) ?? null;
}

/**
 * Read one client-supplied address as a link, or refuse it.
 *
 * A refusal is `null` rather than a throw, like every other parser in this
 * package. What it does NOT do is preserve the input: a link that is recognised
 * is rebuilt here from the parts that were recognised — canonical host, path
 * root, key, and a tail only when it is plainly a slug — so the value that
 * reaches a document, and later a button, is one this side wrote. Everything
 * else about the input, the query and the fragment included, is dropped.
 */
export function parseFileLink(target: string, value: unknown): FileLink | null {
  const addressing = addressingFor(target);
  if (addressing === null || typeof value !== 'string') return null;

  // Parsed by hand rather than through `URL`. This package has no runtime
  // dependencies and runs in a plugin sandbox as well as in a browser, and a
  // pattern that names every part it accepts is also the clearest statement of
  // what it accepts. `https` only: a link is being handed to the operating
  // system, so the scheme is the first thing to pin down.
  const parts = /^https:\/\/([^/?#]+)\/([^/?#]+)\/([^/?#]+)(?:\/([^/?#]*))?(?:[?#][\s\S]*)?$/.exec(value);
  if (parts === null) return null;
  const [, host, root, key, slug] = parts;
  if (host === undefined || root === undefined || key === undefined) return null;
  if (!addressing.hosts.includes(host.toLowerCase())) return null;
  if (!addressing.roots.includes(root)) return null;
  if (!FILE_KEY.test(key)) return null;

  const tail = slug !== undefined && FILE_SLUG.test(slug) ? `/${slug}` : '';
  return {
    target,
    key,
    desktopUrl: `${addressing.scheme}//${root}/${key}${tail}`,
    webUrl: `https://${addressing.canonicalHost}/${root}/${key}${tail}`,
  };
}

/**
 * What a person calls this destination, or the destination's own word for
 * itself when this package has never heard of it.
 */
export function describeTarget(target: string): string {
  return addressingFor(target)?.label ?? target;
}

/**
 * Why this pairing offers no way back to its file — said, rather than shown as
 * a button that is not there.
 *
 * A pairing with no link is the ORDINARY case, not an error, and that is exactly
 * why it has to be spoken: a surface that simply omitted the control would leave
 * a designer unable to tell a build that cannot say where its file lives from a
 * Crystal that lost the address. Never-silent applies to an absence as much as
 * to a cut.
 *
 * Worded here rather than at the surface because the reason is a fact about the
 * destination, and this file is where destinations are described. A second
 * design tool brings its own sentence in its own row.
 */
export function describeMissingFileLink(target: string): string {
  const addressing = addressingFor(target);
  return addressing === null
    ? `Crystal has no way to open a file in ${target}: it does not know how that tool addresses its files.`
    : `No way back to this file: the plugin never told Crystal where it lives. ${addressing.whyUnaddressed}`;
}

/**
 * Build a link from the parts a CLIENT has, rather than reading one it sent.
 *
 * The mirror of {@link parseFileLink}, and here for the reason the README gives
 * about second lists: the key shape, the tail's alphabet and length, the
 * canonical host and the path root are decided once, in this file, so a client
 * cannot come to disagree with the parser that is going to read what it sends.
 * The client supplies only what its host told it — a key, and the file's name.
 *
 * The name is turned into a tail rather than escaped into one: everything
 * outside the tail's alphabet becomes a separator, and a name that survives as
 * nothing at all yields a link with no tail, which opens the same file.
 */
export function buildFileLink(target: string, key: string, name: string): FileLink | null {
  const addressing = addressingFor(target);
  const root = BUILT_ROOT.get(target);
  if (addressing === null || root === undefined || !FILE_KEY.test(key)) return null;
  const slug = name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120);
  const tail = FILE_SLUG.test(slug) ? `/${slug}` : '';
  return {
    target,
    key,
    desktopUrl: `${addressing.scheme}//${root}/${key}${tail}`,
    webUrl: `https://${addressing.canonicalHost}/${root}/${key}${tail}`,
  };
}

/**
 * Read a link back out of a stored pairing.
 *
 * The same door as {@link parseFileLink}, and that is the point: what was stored
 * is a URL this side built, but the document it was stored in synchronizes to
 * everyone who can open it, so the value read back is untrusted for exactly the
 * reason the value that arrived was. Checking it again on the way out costs one
 * regex and closes the difference between "we wrote it" and "we read it".
 */
export function storedFileLink(target: string, stored: string | null): FileLink | null {
  return stored === null ? null : parseFileLink(target, stored);
}
