/**
 * Whether an artifact may be published, and whether it says so where it will be
 * read.
 *
 * The mistake being defended against is not subtle and cannot be argued out of
 * existence: the two profiles emit directories that look the same, and copying
 * the wrong one publishes `enablePrivatePluginApi: true`. So the assertions here
 * are mostly about the OUTCOME a tired person would meet — which filename is in
 * the folder they are holding — rather than about the mechanism producing it.
 *
 * The interesting property is that the verdict reads the artifact rather than
 * the profile label. `judges the artifact, not the label` is the test that pins
 * it, and it is the one that keeps this honest if the profiles ever change what
 * they grant.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CANVAS_SYNC_DESCRIPTION,
  canvasSyncFigmaOptions,
  canvasSyncManifest,
} from '../../figma-client/artifact';
import {
  figmaArtifactRelease,
  privateApiAgreement,
  releaseMarker,
  RELEASE_MARKERS,
  type FigmaArtifact,
} from '../../figma-client/release';
import {
  buildCanvasSyncDistribution,
  finalizeArtifact,
  judgeArtifact,
} from '../../figma-client/build';
import { projectHostManifest } from '@crystal/universal-plugin/tooling';

const temporaryRoots: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    temporaryRoots
      .splice(0)
      .map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function artifactDirectory(): Promise<{
  readonly output: string;
  readonly figma: string;
}> {
  const root = await mkdtemp(join(tmpdir(), 'canvas-sync-release-'));
  temporaryRoots.push(root);
  const output = join(root, 'generated');
  const figma = join(output, 'figma');
  await mkdir(figma, { recursive: true });
  return { output, figma };
}

/** An artifact with nothing wrong with it, as the baseline every case varies. */
function artifact(over: Partial<FigmaArtifact> = {}): FigmaArtifact {
  return {
    manifest: { id: '1485687494525374295', name: 'Crystal' },
    bundle: 'var a=1;',
    ...over,
  };
}

/** The manifest the real build emits for one profile, with an assigned id. */
function projected(distribution: 'development' | 'public-community'): unknown {
  const prior = process.env.FIGMA_PLUGIN_ID;
  process.env.FIGMA_PLUGIN_ID = '1485687494525374295';
  try {
    const projection = projectHostManifest('figma', canvasSyncManifest, {
      description: CANVAS_SYNC_DESCRIPTION,
      figma: canvasSyncFigmaOptions(distribution),
    });
    if (!projection.ok)
      throw new Error(`the ${distribution} projection did not build`);
    return projection.manifest;
  } finally {
    if (prior === undefined) delete process.env.FIGMA_PLUGIN_ID;
    else process.env.FIGMA_PLUGIN_ID = prior;
  }
}

describe('may this artifact be published', () => {
  it('judges the artifact, not the label', () => {
    // THE property. A check on the string 'development' would answer a question
    // about the build script; this answers what these bytes ask Figma for. So a
    // profile that changes what it grants is re-judged by the check already
    // here, rather than by somebody remembering to widen a list.
    const development = figmaArtifactRelease(
      artifact({ manifest: projected('development') }),
    );
    const release = figmaArtifactRelease(
      artifact({ manifest: projected('public-community') }),
    );

    expect(development.publishable).toBe(false);
    expect(development.refusals.map((refusal) => refusal.kind)).toContain(
      'development-grant',
    );
    expect(release.publishable).toBe(true);
    expect(release.refusals).toEqual([]);
  });

  it('recognises the placeholder the projection actually emits', () => {
    // Another matched string rather than a shared one: `release.ts` restates the
    // placeholder rather than importing it, because it must answer the same way
    // whatever `process.env` holds in the process asking. So the drift is
    // possible, and it is silent in the worst direction — a real placeholder
    // build would be marked READY-TO-PUBLISH and rejected at the submission form.
    //
    // Pinned through BEHAVIOUR rather than by comparing the two literals: this
    // builds the manifest the way the build does, with no id supplied.
    const prior = process.env.FIGMA_PLUGIN_ID;
    delete process.env.FIGMA_PLUGIN_ID;
    try {
      const projection = projectHostManifest('figma', canvasSyncManifest, {
        description: CANVAS_SYNC_DESCRIPTION,
        figma: canvasSyncFigmaOptions('public-community'),
      });
      const verdict = figmaArtifactRelease(
        artifact({ manifest: projection.ok ? projection.manifest : {} }),
      );

      expect(verdict.refusals.map((refusal) => refusal.kind)).toContain(
        'unregistered-identity',
      );
    } finally {
      if (prior !== undefined) process.env.FIGMA_PLUGIN_ID = prior;
    }
  });

  it('names the key rather than reporting a count', () => {
    // A refusal a person cannot act on is the thing the never-silent rule is
    // against. "1 problem" sends somebody reading source; the key does not.
    const [refusal] = figmaArtifactRelease(
      artifact({ manifest: { enablePrivatePluginApi: true } }),
    ).refusals;

    expect(refusal?.detail).toContain('enablePrivatePluginApi');
  });

  it('refuses an artifact Figma could not import in the first place', () => {
    // The placeholder id is not a publishing hazard, it is a build that cannot
    // be loaded at all — so a marker calling it ready would be false in a way
    // somebody discovers at the submission form.
    const verdict = figmaArtifactRelease(
      artifact({ manifest: { id: '__FIGMA_PLUGIN_ID__' } }),
    );

    expect(verdict.publishable).toBe(false);
    expect(verdict.refusals.map((refusal) => refusal.kind)).toEqual([
      'unregistered-identity',
    ]);
    expect(verdict.refusals[0]?.detail).toContain('FIGMA_PLUGIN_ID');
  });

  it('collects every reason rather than stopping at the first', () => {
    // Somebody about to submit wants the list. Reporting one item at a time
    // turns one look at a folder into as many builds as there are problems.
    const verdict = figmaArtifactRelease(
      artifact({
        manifest: { id: '__FIGMA_PLUGIN_ID__', enablePrivatePluginApi: true },
      }),
    );

    expect(verdict.refusals.map((refusal) => refusal.kind)).toEqual([
      'development-grant',
      'unregistered-identity',
    ]);
  });

  it('survives a manifest that is not the shape it expects', () => {
    // It parses JSON off disk, so the shape is an assumption rather than a fact.
    // Failing closed is right here: an artifact nobody can read is not one to
    // publish, but neither is it worth crashing a build over.
    for (const manifest of [null, undefined, 'a string', 42, []]) {
      expect(() => figmaArtifactRelease(artifact({ manifest }))).not.toThrow();
    }
    expect(figmaArtifactRelease(artifact({ manifest: null })).publishable).toBe(
      true,
    );
  });
});

describe('does the code reach for the private API exactly when the manifest asks', () => {
  it('catches a read that survived into an ungranted artifact', () => {
    // The shipping hazard: Figma documents nothing about what an ungranted read
    // of `figma.fileKey` does, so this is the one that could kill a pairing on
    // the only distribution the plugin ships to.
    const problem = privateApiAgreement(
      artifact({ bundle: 'let k=figma.fileKey;' }),
    );

    expect(problem).toContain('does not ask for the private plugin API');
  });

  it('catches a grant whose read is missing, which is the silent one', () => {
    // What a mistyped compile-time constant produces: the substitution does not
    // happen, the guard reads `undefined`, and the DEVELOPMENT build stops
    // producing file links while every Community-build test goes on passing.
    const problem = privateApiAgreement(
      artifact({
        manifest: { enablePrivatePluginApi: true },
        bundle: 'var a=1;',
      }),
    );

    expect(problem).toContain('never reads');
    expect(problem).toContain('artifact.ts');
  });

  it('says nothing when the two agree, in either direction', () => {
    expect(privateApiAgreement(artifact())).toBeNull();
    expect(
      privateApiAgreement(
        artifact({
          manifest: { enablePrivatePluginApi: true },
          bundle: 'let k=figma.fileKey;',
        }),
      ),
    ).toBeNull();
  });
});

describe('the verdict is a filename, because that is what gets read', () => {
  it('names the file the answer, not the topic', () => {
    // A person about to submit is holding a folder and spends two seconds on
    // it. The name has to be the answer; a body they never open is not one.
    expect(releaseMarker({ publishable: true, refusals: [] }).filename).toBe(
      'READY-TO-PUBLISH.txt',
    );
    expect(
      releaseMarker({
        publishable: false,
        refusals: [{ kind: 'development-grant', detail: 'because' }],
      }).filename,
    ).toBe('DO-NOT-PUBLISH.txt');
  });

  it('sends the reader somewhere, and only then explains', () => {
    const marker = releaseMarker({
      publishable: false,
      refusals: [
        {
          kind: 'development-grant',
          detail: 'the manifest asks for `enablePrivatePluginApi`.',
        },
      ],
    });

    expect(marker.body).toContain('generated/public-community/figma/');
    expect(marker.body).toContain('enablePrivatePluginApi');
  });

  it('does not let READY-TO-PUBLISH mean more than it does', () => {
    // The build cannot see an icon, a thumbnail or a privacy policy. A marker
    // whose name is broader than its evidence is the same class of mistake this
    // whole mechanism exists to prevent.
    const marker = releaseMarker({ publishable: true, refusals: [] });

    expect(marker.body).toContain('does NOT say');
    expect(marker.body).toContain('privacy policy');
  });

  it('offers exactly two names, so a directory can be cleared of the other', () => {
    // Two markers in one folder would be worse than none: each is a confident
    // answer, and the reader has no way to tell which build wrote which.
    expect([...RELEASE_MARKERS]).toEqual([
      'DO-NOT-PUBLISH.txt',
      'READY-TO-PUBLISH.txt',
    ]);
    expect(new Set(RELEASE_MARKERS).size).toBe(RELEASE_MARKERS.length);
  });
});

describe('failed artifact builds invalidate release markers', () => {
  it('removes a stale ready marker before private-API agreement throws', async () => {
    const { output, figma } = await artifactDirectory();
    await writeFile(join(figma, 'READY-TO-PUBLISH.txt'), 'stale confidence');
    await writeFile(
      join(figma, 'manifest.json'),
      JSON.stringify({ id: '1485687494525374295' }),
    );
    await writeFile(join(figma, 'code.js'), 'let k=figma.fileKey;');

    await expect(judgeArtifact('public-community', output)).rejects.toThrow(
      'inconsistent with its own manifest',
    );
    await expect(
      readFile(join(figma, 'READY-TO-PUBLISH.txt'), 'utf8'),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('removes a stale ready marker before the public scrub throws', async () => {
    const { output, figma } = await artifactDirectory();
    await writeFile(join(figma, 'READY-TO-PUBLISH.txt'), 'stale confidence');
    await writeFile(
      join(figma, 'manifest.json'),
      JSON.stringify({ id: '1485687494525374295' }),
    );
    await writeFile(join(figma, 'code.js'), 'const ticket = "CRY-191";');

    await expect(finalizeArtifact('public-community', output)).rejects.toThrow(
      'still carries internal references',
    );
    await expect(
      readFile(join(figma, 'READY-TO-PUBLISH.txt'), 'utf8'),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('removes legacy profile output and stale markers before the builder can fail', async () => {
    const { output, figma } = await artifactDirectory();
    const legacy = join(output, 'glaze');
    await mkdir(legacy, { recursive: true });
    await writeFile(join(legacy, 'code.js'), 'pre-rename bundle');
    await writeFile(join(figma, 'READY-TO-PUBLISH.txt'), 'stale confidence');
    const build = vi.fn(async () => {
      await expect(
        readFile(join(legacy, 'code.js'), 'utf8'),
      ).rejects.toMatchObject({
        code: 'ENOENT',
      });
      throw new Error('builder failure sentinel');
    });

    await expect(
      buildCanvasSyncDistribution('development', output, build),
    ).rejects.toThrow('builder failure sentinel');
    expect(build).toHaveBeenCalledOnce();
    await expect(
      readFile(join(figma, 'READY-TO-PUBLISH.txt'), 'utf8'),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
