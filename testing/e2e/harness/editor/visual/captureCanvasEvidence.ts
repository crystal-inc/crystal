import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { browser } from '@wdio/globals';

import type { ExecutionContext } from '../../../config/executionProfile.ts';
import { artifactPath, assertVisualTag } from './visualArtifacts.ts';

/**
 * Persist an investigation screenshot without turning it into a pixel baseline.
 * The run id owns the file, so repeated local/CI runs never overwrite evidence
 * from another execution profile.
 */
export async function captureCanvasEvidence(
  execution: ExecutionContext,
  root: WebdriverIO.Element,
  tag: string,
): Promise<void> {
  assertVisualTag(tag);
  const path = artifactPath(execution, 'investigation', `${tag}.png`);
  const png = Buffer.from(
    await browser.takeElementScreenshot(root.elementId),
    'base64',
  );
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, png);
}
