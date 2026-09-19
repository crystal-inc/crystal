import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { glyphMaskFromPng, type GlyphMask } from './glyphMask.ts';
import { LOBSTER_FONT_SHA256 } from '../../../services/fontFixture/FontFixtureServer.ts';

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(import.meta.dirname, '../../../../..');

interface OracleMetadata {
  readonly probe: string;
  readonly glyphIds: readonly number[];
  readonly targetInkPixels: number;
  readonly interInkPixels: number;
}

export interface FontOracle extends OracleMetadata {
  readonly target: GlyphMask;
  readonly inter: GlyphMask;
}

export function parseFontOracleMetadata(stdout: string): OracleMetadata {
  const value: unknown = JSON.parse(stdout.trim());
  if (!value || typeof value !== 'object')
    throw new Error('Invalid font oracle metadata');
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.probe !== 'string' ||
    !Array.isArray(candidate.glyphIds) ||
    candidate.glyphIds.length === 0 ||
    candidate.glyphIds.some(
      (glyph) => !Number.isSafeInteger(glyph) || Number(glyph) <= 0,
    ) ||
    typeof candidate.targetInkPixels !== 'number' ||
    candidate.targetInkPixels <= 0 ||
    typeof candidate.interInkPixels !== 'number' ||
    candidate.interInkPixels <= 0
  ) {
    throw new Error('Font oracle did not prove glyph coverage and painted ink');
  }
  return candidate as unknown as OracleMetadata;
}

export async function loadFontOracle(): Promise<FontOracle> {
  const fontPath = resolve(
    REPO_ROOT,
    'testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf',
  );
  const bytes = await readFile(fontPath);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== LOBSTER_FONT_SHA256) {
    throw new Error(`Font oracle fixture digest mismatch: ${digest}`);
  }

  const oracleBinary = resolve(
    REPO_ROOT,
    'packages/render-core/target/debug/examples/font_oracle',
  );
  const directory = await mkdtemp(join(tmpdir(), 'crystal-font-oracle-'));
  const targetPath = join(directory, 'target.png');
  const interPath = join(directory, 'inter.png');
  try {
    const { stdout } = await execFileAsync(oracleBinary, [
      fontPath,
      targetPath,
      interPath,
    ]);
    const metadata = parseFontOracleMetadata(stdout);
    const [targetPng, interPng] = await Promise.all([
      readFile(targetPath),
      readFile(interPath),
    ]);
    return {
      ...metadata,
      target: glyphMaskFromPng(targetPng),
      inter: glyphMaskFromPng(interPng),
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
