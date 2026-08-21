/**
 * Build the Figma artifact for the canvas-sync client.
 *
 * One source, one canonical manifest, one artifact per distribution profile —
 * the same pipeline every universal plugin uses. What it declares lives in
 * `artifact.ts`, next to the reasoning for the one unusual grant.
 *
 * The public profile then has its internal prose taken out, and is checked. See
 * `internalProse.ts` for what that means and why it is safe; the check is here
 * because a build is the last moment anything can still be stopped.
 *
 * Every profile is then JUDGED, and the judgement is written into its own
 * directory as a marker file whose NAME is the answer — see `release.ts`. The
 * build is also the only place two claims about the emitted bytes can be checked
 * at all: that a public artifact carries no development-only grant, and that the
 * code reaches for the private plugin API exactly when the manifest asks for it.
 * Both are properties of the bundle, and the bundle does not exist until here.
 */

import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  buildUniversalPlugin,
  type FigmaDistributionProfile,
} from '@crystal/universal-plugin/tooling';
import {
  CANVAS_SYNC_DESCRIPTION,
  canvasSyncFigmaDefines,
  canvasSyncFigmaOptions,
  canvasSyncManifest,
} from './artifact';
import { countOccurrences, stripInternalProse } from './internalProse';
import {
  figmaArtifactRelease,
  privateApiAgreement,
  releaseMarker,
  RELEASE_MARKERS,
} from './release';

const distributions: readonly FigmaDistributionProfile[] = [
  'development',
  'public-community',
];

/**
 * Tokens that must not survive into a public artifact, at any count.
 *
 * A ticket id is the clearest case: it is an internal reference to an internal
 * tracker, it means nothing to anybody who could read it, and there is no
 * legitimate reason for one to be in a shipped bundle. The build fails rather
 * than warns, because a warning during a build nobody watches is not a gate.
 */
const FORBIDDEN_IN_PUBLIC = ['CRY-'] as const;

/**
 * Tokens the build MEASURES and prints rather than forbidding.
 *
 * These survive the strip by design: they are the registry's own host columns,
 * which the artifact reads and which must match the source exactly. Printing
 * the count keeps the residue a decision somebody made and can revisit, rather
 * than a fact that quietly stops being true.
 */
const REPORTED_IN_PUBLIC = ['crystal', 'penpot'] as const;

type CanvasSyncBuilder = typeof buildUniversalPlugin;

async function clearReleaseMarkers(outputDirectory: string): Promise<void> {
  const figmaDirectory = join(outputDirectory, 'figma');
  await Promise.all(
    RELEASE_MARKERS.map((marker) =>
      rm(join(figmaDirectory, marker), { force: true }),
    ),
  );
}

async function prepareArtifactBuild(outputDirectory: string): Promise<void> {
  // A marker describes a completed build, so invalidate it before any step
  // that can throw. The pre-rename host directory is deliberately not a build
  // target and must never remain beside the loadable Figma manifest.
  await clearReleaseMarkers(outputDirectory);
  await rm(join(outputDirectory, 'glaze'), { recursive: true, force: true });
}

/**
 * Take the prose out of the built public bundle, then check what is left.
 *
 * Read-modify-write on the emitted file rather than an option passed into the
 * bundler, because the bundler's input surface has no hook for it — and adding
 * one would mean changing a package shared by every plugin for a decision that
 * belongs to this artifact.
 */
async function scrubPublicBundle(outputDirectory: string): Promise<void> {
  const bundlePath = fileURLToPath(
    new URL('figma/code.js', `file://${outputDirectory}/`),
  );
  const original = await readFile(bundlePath, 'utf8');
  const { code, notesEmptied, bytesRemoved } = stripInternalProse(original);

  const offending = FORBIDDEN_IN_PUBLIC.map((token) => ({
    token,
    count: countOccurrences(code, token),
  })).filter((entry) => entry.count > 0);
  if (offending.length > 0) {
    const named = offending
      .map((entry) => `${entry.token} (${entry.count})`)
      .join(', ');
    throw new Error(
      `the public canvas-sync artifact still carries internal references after the strip: ${named}. ` +
        'Either the prose moved out of a capability note, or a new source of it arrived — find it before shipping.',
    );
  }

  await writeFile(bundlePath, code, 'utf8');

  const residue = REPORTED_IN_PUBLIC.map(
    (token) => `${token} ×${countOccurrences(code, token)}`,
  ).join(', ');
  console.log(
    `public artifact: emptied ${notesEmptied} capability notes (${bytesRemoved} bytes). ` +
      `Remaining as registry data: ${residue}.`,
  );
}

/**
 * Judge one built artifact, and leave the verdict where somebody will meet it.
 *
 * Runs for EVERY profile, reading that directory's own manifest and bundle
 * rather than the name of the profile that produced them — so a profile whose
 * grants change is re-judged by the check that is already here, instead of by
 * somebody remembering to update a list of which directory is the safe one.
 *
 * The stale marker is removed first. Two markers in one directory would be worse
 * than none, because each of them is a confident answer.
 */
export async function judgeArtifact(
  distribution: FigmaDistributionProfile,
  outputDirectory: string,
): Promise<void> {
  const figmaDirectory = fileURLToPath(
    new URL('figma/', `file://${outputDirectory}/`),
  );
  // Clear both answers before any artifact read or consistency check. A stale
  // READY marker must not survive malformed JSON, missing files, or a private
  // API disagreement.
  await clearReleaseMarkers(outputDirectory);
  const artifact = {
    manifest: JSON.parse(
      await readFile(`${figmaDirectory}manifest.json`, 'utf8'),
    ) as unknown,
    bundle: await readFile(`${figmaDirectory}code.js`, 'utf8'),
  };

  // Checked before anything is written, and for both profiles, because a
  // disagreement here is a bug in either direction — see `privateApiAgreement`.
  // It is also the ONLY place either direction is visible: the guard folds at
  // bundle time, so no test of the source can see which way it folded.
  const disagreement = privateApiAgreement(artifact);
  if (disagreement !== null) {
    throw new Error(
      `the ${distribution} canvas-sync artifact is inconsistent with its own manifest: ${disagreement}`,
    );
  }

  const verdict = figmaArtifactRelease(artifact);
  const marker = releaseMarker(verdict);
  await writeFile(`${figmaDirectory}${marker.filename}`, marker.body, 'utf8');

  // A public artifact carrying a development-only grant is the mistake this
  // whole mechanism exists to prevent, and a marker file is a warning rather
  // than a gate — so at the one moment it can still be stopped, it is.
  const grants = verdict.refusals.filter(
    (refusal) => refusal.kind === 'development-grant',
  );
  if (distribution === 'public-community' && grants.length > 0) {
    throw new Error(
      `the public canvas-sync artifact must not be built with a development-only grant: ` +
        `${grants.map((refusal) => refusal.detail).join(' ')}`,
    );
  }

  console.log(`${distribution} artifact: ${marker.filename}`);
  for (const refusal of verdict.refusals)
    console.log(`  [${refusal.kind}] ${refusal.detail}`);
}

export async function finalizeArtifact(
  distribution: FigmaDistributionProfile,
  outputDirectory: string,
): Promise<void> {
  // `scrubPublicBundle` can fail before `judgeArtifact` gets a chance to clear
  // the previous verdict, so invalidation belongs at the start of finalization.
  await clearReleaseMarkers(outputDirectory);
  if (distribution === 'public-community') {
    await scrubPublicBundle(outputDirectory);
  }
  await judgeArtifact(distribution, outputDirectory);
}

export async function buildCanvasSyncDistribution(
  distribution: FigmaDistributionProfile,
  outputDirectory: string,
  build: CanvasSyncBuilder = buildUniversalPlugin,
): Promise<void> {
  await prepareArtifactBuild(outputDirectory);
  await build({
    sourceEntry: fileURLToPath(new URL('./source/main.ts', import.meta.url)),
    uiEntry: fileURLToPath(new URL('./source/ui.html', import.meta.url)),
    outputDirectory,
    manifest: canvasSyncManifest,
    description: CANVAS_SYNC_DESCRIPTION,
    figma: canvasSyncFigmaOptions(distribution),
    // What the client's source is allowed to reach for, decided by the same
    // function that decides what the manifest asks Figma for. A capability the
    // manifest does not request must not be touched by the code, and the only
    // way to keep those two answers identical is to derive both from one.
    define: canvasSyncFigmaDefines(distribution),
  });
  // After the scrub, so the judgement reads the bytes that will actually ship.
  await finalizeArtifact(distribution, outputDirectory);
}

export async function buildCanvasSyncArtifacts(): Promise<void> {
  for (const distribution of distributions) {
    const outputDirectory = fileURLToPath(
      new URL(`../generated/${distribution}`, import.meta.url),
    );
    await buildCanvasSyncDistribution(distribution, outputDirectory);
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await buildCanvasSyncArtifacts();
}
