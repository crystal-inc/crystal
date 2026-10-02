import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { expect } from '@wdio/globals';

import { createHarness } from '../../../harness/index.ts';
import {
  findAllByAccessibleName,
  waitForUniqueByAccessibleName,
} from '../../../harness/core/accessibility/element.ts';
import {
  createFileTransport,
  FILE_OUTPUT_DIR,
  listExportedFiles,
} from '../../../harness/core/files.ts';
import { waitUntil } from '../../../harness/core/wait.ts';

/**
 * A mirror of `E2E_PROJECT.name` in the product's
 * `features/e2e-fixtures/scenarioCatalog.ts`: specs never import the product,
 * and the E2E workspace — and so this import — lives in that project.
 */
const E2E_PROJECT_NAME = 'E2E project';
/** An imported `.crystal` workspace is named after its file… */
const IMPORTED_WORKSPACE_NAME = 'round-trip';
/** …and exported under the workspace's name. */
const EXPORTED_FILE_NAME = 'round-trip.crystal';
/** Import, navigation and the editor boot are one user wait, not one render. */
const EDITOR_OPEN_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 30_000;
/** A `.crystal` file is a zip container: the local file header `PK\x03\x04`. */
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04] as const;

const harness = createHarness();

async function clickNamed(name: string): Promise<void> {
  await harness.input.clickControl(
    await waitForUniqueByAccessibleName(
      harness.target,
      harness.automationProfile,
      name,
    ),
  );
}

const LEAVE_EDITOR = 'Go to dashboard';

describe('editor file — a design leaving and re-entering as .crystal', () => {
  // Leave whatever editor the test ended in — pass or fail — so the next
  // spec's scenario reset cold-opens the E2E workspace from the dashboard
  // instead of cheap-resetting inside the imported one. Absent means the test
  // already ended on the dashboard or project page.
  afterEach(async () => {
    const [back] = await findAllByAccessibleName(
      harness.target,
      harness.automationProfile,
      LEAVE_EDITOR,
    );
    if (back !== undefined) await harness.input.clickControl(back);
  });

  it('FILE-CRYSTAL-001 — a committed .crystal imports as a new workspace whose layers are selectable, and Export .crystal writes a file of that name', async () => {
    await harness.app.prepareScenario('empty');
    // A stale export from an earlier run would make Chrome write
    // `round-trip (1).crystal`, and the name this spec waits for would already exist.
    await mkdir(FILE_OUTPUT_DIR, { recursive: true });
    await rm(join(FILE_OUTPUT_DIR, EXPORTED_FILE_NAME), { force: true });

    // The import lives on the project page, one level above the editor.
    await clickNamed(LEAVE_EDITOR);
    await clickNamed(E2E_PROJECT_NAME);
    const importButton = await waitForUniqueByAccessibleName(
      harness.target,
      harness.automationProfile,
      'Import .crystal',
    );
    // The button creates the hidden file input when clicked, and the transport
    // fills that input — so the two run together rather than one after the other.
    const transport = createFileTransport(
      harness.target,
      harness.automationProfile,
    );
    await Promise.all([
      transport.importDocument('round-trip.crystal'),
      harness.input.clickControl(importButton),
    ]);

    // A clean import opens the new workspace straight away; its crumb names it.
    const crumb = `${E2E_PROJECT_NAME} / ${IMPORTED_WORKSPACE_NAME}`;
    await waitForUniqueByAccessibleName(
      harness.target,
      harness.automationProfile,
      crumb,
      { timeout: EDITOR_OPEN_TIMEOUT_MS },
    );
    await harness.editor.setPanels('open');
    await harness.editor.selectLayerPath(['Hero', 'Card']);
    await harness.editor.waitForSelectedNames(['Card']);

    await clickNamed(crumb);
    await clickNamed('Export .crystal');
    await waitUntil(
      async () => (await listExportedFiles()).includes(EXPORTED_FILE_NAME),
      {
        description: `${EXPORTED_FILE_NAME} downloaded into ${FILE_OUTPUT_DIR}`,
        timeout: DOWNLOAD_TIMEOUT_MS,
      },
    );
    const exported = await readFile(join(FILE_OUTPUT_DIR, EXPORTED_FILE_NAME));
    expect([...exported.subarray(0, ZIP_SIGNATURE.length)]).toEqual([
      ...ZIP_SIGNATURE,
    ]);
  });
});
