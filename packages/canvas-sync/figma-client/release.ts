/**
 * Whether a built Figma artifact may be PUBLISHED, decided from the artifact.
 *
 * The build emits two directories whose `code.js` and `ui.html` were, until
 * recently, byte-identical; they differ by one manifest key. Nothing marked
 * which of them was releasable, so publishing from `generated/development/`
 * would ship `enablePrivatePluginApi: true` — the one key that must never reach
 * a public listing — and the mistake it takes is copying the wrong folder.
 *
 * Two things follow from that, and they shape everything here.
 *
 * **It reads the ARTIFACT, not the profile label.** A check on the string
 * `'development'` would answer a question about the build script; the question
 * that matters is what these bytes actually ask Figma for. So if somebody ever
 * turns the private API on for the public profile, that directory is refused
 * automatically, by the check that was already there, rather than by somebody
 * remembering to widen a list.
 *
 * **The verdict is written INTO the directory.** A person about to submit is
 * holding a folder, not a report, so the answer has to be in the folder — as a
 * filename, which is readable at a glance in any file manager or archive, rather
 * than as a line inside a file nobody opens. Exactly one of the two markers is
 * present in every artifact: absence of both is itself a signal, because it means
 * the build did not reach this step.
 *
 * What this does NOT decide is whether the listing is ready. An icon, a
 * thumbnail, a privacy policy and the description are checked by people. The
 * marker says so out loud, because a file called READY-TO-PUBLISH that meant
 * something narrower than it says would be the same class of mistake this exists
 * to prevent.
 */

/** Why an artifact may not be published. A closed set, so each has a sentence. */
export type ReleaseRefusalKind =
  /** It carries a grant only a development or organization-private build may have. */
  | 'development-grant'
  /** Figma has not assigned it an identity, so Figma cannot even import it. */
  | 'unregistered-identity';

export interface ReleaseRefusal {
  readonly kind: ReleaseRefusalKind;
  /** What was found and why it stops a release — named, never counted. */
  readonly detail: string;
}

export interface ReleaseVerdict {
  readonly publishable: boolean;
  readonly refusals: readonly ReleaseRefusal[];
}

/**
 * The placeholder identity the projection emits when nobody has supplied one.
 *
 * Restated here rather than imported from `artifact.ts`, which reads
 * `process.env` to decide it: this module answers questions about bytes on disk
 * and must give the same answer whatever the environment of the process asking.
 * A test pins the two agreeing.
 */
const PLACEHOLDER_PLUGIN_ID = '__FIGMA_PLUGIN_ID__';

/**
 * The one Figma property this client reads that needs the private plugin API.
 *
 * Singular on purpose. A second one would not be another entry in an array — it
 * would be a decision about whether the check still means "reaches for it
 * exactly when granted", which holds only while every such read is
 * unconditional. Adding one is a change to this comment as much as to this line.
 */
const PRIVATE_API_PROPERTY = 'figma.fileKey';

/** The parts of a built artifact this module reads. */
export interface FigmaArtifact {
  /** `figma/manifest.json`, parsed. Untrusted shape: it came off disk. */
  readonly manifest: unknown;
  /** `figma/code.js`, as text. */
  readonly bundle: string;
}

function manifestField(manifest: unknown, key: string): unknown {
  if (typeof manifest !== 'object' || manifest === null) return undefined;
  return (manifest as Record<string, unknown>)[key];
}

/** Whether the manifest asks Figma for the private plugin API. */
export function grantsPrivateApi(manifest: unknown): boolean {
  return manifestField(manifest, 'enablePrivatePluginApi') === true;
}

/**
 * May this artifact be published?
 *
 * Every refusal names the thing and the reason, and they accumulate rather than
 * short-circuiting: somebody about to submit wants the whole list, not the first
 * item of it.
 */
export function figmaArtifactRelease(artifact: FigmaArtifact): ReleaseVerdict {
  const refusals: ReleaseRefusal[] = [];

  if (grantsPrivateApi(artifact.manifest)) {
    refusals.push({
      kind: 'development-grant',
      detail:
        'the manifest asks for `enablePrivatePluginApi`. Figma grants that to development builds and to '
        + 'plugins private to an organization; a public Community listing is neither, and this is the one key '
        + 'that must never reach one.',
    });
  }

  if (manifestField(artifact.manifest, 'id') === PLACEHOLDER_PLUGIN_ID) {
    refusals.push({
      kind: 'unregistered-identity',
      detail:
        `the plugin id is still the placeholder \`${PLACEHOLDER_PLUGIN_ID}\`. Figma mints an id per plugin and `
        + 'refuses to import an artifact carrying anything else, so this one cannot be submitted or even loaded. '
        + 'Get one from Plugins → Development → New plugin… and export it as FIGMA_PLUGIN_ID before building.',
    });
  }

  return { publishable: refusals.length === 0, refusals };
}

/**
 * Does the CODE reach for the private plugin API exactly when the manifest asks?
 *
 * A sentence describing the disagreement, or `null`. Both directions are wrong
 * and neither is loud on its own, which is why a build looks:
 *
 * - **Reaching without the grant** is the shipping hazard. Figma documents
 *   nothing about what an ungranted read of `figma.fileKey` does at runtime, so
 *   an artifact that still contains the read is one whose pairing may die on the
 *   only distribution it ships to.
 * - **The grant without the read** is the quieter one, and it is what a mistyped
 *   compile-time constant produces: the substitution silently does not happen,
 *   the guard reads `undefined`, and the DEVELOPMENT build stops producing file
 *   links while every test modelling the Community build goes on passing.
 *
 * It is a claim about the emitted bytes, which is the only place either mistake
 * is visible — the guard folds at bundle time, so nothing before that can tell.
 */
export function privateApiAgreement(artifact: FigmaArtifact): string | null {
  const granted = grantsPrivateApi(artifact.manifest);
  const reaches = artifact.bundle.includes(PRIVATE_API_PROPERTY);
  if (granted === reaches) return null;
  return granted
    ? `the manifest asks for the private plugin API but the bundle never reads \`${PRIVATE_API_PROPERTY}\`. `
      + 'The compile-time constant that gates it was probably not substituted — check that the name in '
      + '`artifact.ts` and the one spelled in `source/main.ts` are the same identifier.'
    : `the bundle reads \`${PRIVATE_API_PROPERTY}\` but the manifest does not ask for the private plugin API. `
      + 'An artifact must not reach for a capability it was not granted; the guard around that read has been '
      + 'removed, bypassed, or written so the bundler could not fold it away.';
}

/** A marker file: its name carries the verdict, its body carries the reasons. */
export interface ReleaseMarker {
  readonly filename: string;
  readonly body: string;
}

const REFUSED_MARKER = 'DO-NOT-PUBLISH.txt';
const PUBLISHABLE_MARKER = 'READY-TO-PUBLISH.txt';

/** Both names, so a caller can clear the other one and never leave two. */
export const RELEASE_MARKERS = [REFUSED_MARKER, PUBLISHABLE_MARKER] as const;

/**
 * The file that goes in the artifact directory, said in full sentences.
 *
 * Addressed to somebody who is about to submit and has one folder open, so it
 * answers in this order: whether to stop, which directory to use instead, and
 * only then why. The reasons are last because the first two are what is needed
 * in the two seconds anyone spends on a file like this.
 */
export function releaseMarker(verdict: ReleaseVerdict): ReleaseMarker {
  if (verdict.publishable) {
    return {
      filename: PUBLISHABLE_MARKER,
      body:
        'READY TO PUBLISH\n\n'
        + 'This directory is the canvas-sync Figma artifact built for the public Community listing.\n'
        + 'It carries no development-only grant and a Figma-assigned plugin id.\n\n'
        + 'What this does NOT say: that the listing is complete. The privacy policy, the description,\n'
        + 'the documentation link, the icon and the thumbnail are checked by people, not by the build.\n\n'
        + 'Written by figma-client/build.ts. Exactly one of DO-NOT-PUBLISH.txt / READY-TO-PUBLISH.txt\n'
        + 'is present in each artifact; if neither is, the build did not finish and nothing here is trustworthy.\n',
    };
  }
  const reasons = verdict.refusals.map((refusal) => `  - [${refusal.kind}] ${refusal.detail}`).join('\n\n');
  return {
    filename: REFUSED_MARKER,
    body:
      'DO NOT PUBLISH THIS DIRECTORY\n\n'
      + 'Publish generated/public-community/figma/ instead, and only when it carries READY-TO-PUBLISH.txt.\n\n'
      + 'Refused because:\n\n'
      + `${reasons}\n\n`
      + 'Written by figma-client/build.ts, from this directory\'s own manifest and bundle rather than from\n'
      + 'the name of the profile that produced it. Exactly one of DO-NOT-PUBLISH.txt / READY-TO-PUBLISH.txt\n'
      + 'is present in each artifact; if neither is, the build did not finish and nothing here is trustworthy.\n',
  };
}
