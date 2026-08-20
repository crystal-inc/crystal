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
  /** Web hosts whose URLs name this tool's files. Matched exactly, never by suffix. */
  readonly hosts: readonly string[];
  /** Path roots that introduce a file key. Matched exactly. */
  readonly roots: readonly string[];
  /** The scheme the desktop application registers, with its colon. */
  readonly scheme: string;
  /** The canonical web host links are rebuilt onto. */
  readonly canonicalHost: string;
}

const FILE_ADDRESSING: Readonly<Record<string, FileAddressing>> = {
  // Figma's desktop deep link is the web URL with the origin replaced by the
  // scheme — `https://www.figma.com/design/KEY/Name` becomes
  // `figma://design/KEY/Name` — which is what "Open in desktop app" produces.
  // Keeping the path root rather than picking one is deliberate: `file` and
  // `design` both address a design file, and rewriting one into the other would
  // be this package guessing about a URL space it does not own.
  figma: {
    hosts: ['figma.com', 'www.figma.com'],
    roots: ['file', 'design'],
    scheme: 'figma:',
    canonicalHost: 'www.figma.com',
  },
};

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
 */
const FILE_SLUG = /^[A-Za-z0-9._~%-]{1,120}$/;

/** Which destinations this package knows how to build a link for. */
export const FILE_LINK_TARGETS: readonly string[] = Object.keys(FILE_ADDRESSING);

/**
 * Read one client-supplied address as a link, or refuse it.
 *
 * REFUSES rather than repairs, like every other parser in this package. The
 * returned URLs are built here from the parts that were recognised, so the value
 * that reaches a document — and later a button — is one this side wrote.
 */
export function parseFileLink(target: string, value: unknown): FileLink | null {
  const addressing = FILE_ADDRESSING[target];
  if (addressing === undefined || typeof value !== 'string') return null;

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
