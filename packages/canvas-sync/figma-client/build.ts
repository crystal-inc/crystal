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
 */

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildUniversalPlugin, type FigmaDistributionProfile } from '@glaze/universal-plugin/tooling';
import { CANVAS_SYNC_DESCRIPTION, canvasSyncFigmaOptions, canvasSyncManifest } from './artifact';
import { countOccurrences, stripInternalProse } from './internalProse';

const distributions: readonly FigmaDistributionProfile[] = ['development', 'public-community'];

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
const REPORTED_IN_PUBLIC = ['glaze', 'penpot'] as const;

/**
 * Take the prose out of the built public bundle, then check what is left.
 *
 * Read-modify-write on the emitted file rather than an option passed into the
 * bundler, because the bundler's input surface has no hook for it — and adding
 * one would mean changing a package shared by every plugin for a decision that
 * belongs to this artifact.
 */
async function scrubPublicBundle(outputDirectory: string): Promise<void> {
  const bundlePath = fileURLToPath(new URL('figma/code.js', `file://${outputDirectory}/`));
  const original = await readFile(bundlePath, 'utf8');
  const { code, notesEmptied, bytesRemoved } = stripInternalProse(original);

  const offending = FORBIDDEN_IN_PUBLIC.map((token) => ({ token, count: countOccurrences(code, token) })).filter(
    (entry) => entry.count > 0,
  );
  if (offending.length > 0) {
    const named = offending.map((entry) => `${entry.token} (${entry.count})`).join(', ');
    throw new Error(
      `the public canvas-sync artifact still carries internal references after the strip: ${named}. `
        + 'Either the prose moved out of a capability note, or a new source of it arrived — find it before shipping.',
    );
  }

  await writeFile(bundlePath, code, 'utf8');

  const residue = REPORTED_IN_PUBLIC.map((token) => `${token} ×${countOccurrences(code, token)}`).join(', ');
  console.log(
    `public artifact: emptied ${notesEmptied} capability notes (${bytesRemoved} bytes). `
      + `Remaining as registry data: ${residue}.`,
  );
}

for (const distribution of distributions) {
  const outputDirectory = fileURLToPath(new URL(`../generated/${distribution}`, import.meta.url));
  await buildUniversalPlugin({
    sourceEntry: fileURLToPath(new URL('./source/main.ts', import.meta.url)),
    uiEntry: fileURLToPath(new URL('./source/ui.html', import.meta.url)),
    outputDirectory,
    manifest: canvasSyncManifest,
    description: CANVAS_SYNC_DESCRIPTION,
    figma: canvasSyncFigmaOptions(distribution),
  });
  // Only the public profile. The development artifact is loaded from disk by
  // whoever built it, so its prose reaches nobody it was not already written
  // for — and leaving the two artifacts genuinely different is worth something
  // on its own, given they were byte-identical apart from one manifest key.
  if (distribution === 'public-community') await scrubPublicBundle(outputDirectory);
}
