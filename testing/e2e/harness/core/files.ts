import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { browser } from "@wdio/globals";

import { fileAdapterKey, type FileAdapterKey } from "./runtime/adapters.ts";
import { createMacOsShell } from "../native/macosShell.ts";
import type { E2ETarget } from "./runtime/target.ts";
import type { AutomationProfile } from "./runtime/automationProfile.ts";

/**
 * Typed file-fixture boundary for the file-import/export suites.
 *
 * It owns the two things a file journey needs that are NOT accessible-name
 * transport: the paths of committed INPUT documents + the generated OUTPUT
 * directory, and the ONE transport that selects a document. Import on the web
 * target is a hidden `<input type="file">` upload; on macOS it is a native open
 * panel. Both hide behind
 * `createFileTransport(automationProfile).importDocument(id)` so a
 * spec never branches on host and never touches the non-accessible file input
 * except through this single seam.
 *
 * Assertions built on this boundary inspect VISIBLE product surfaces — import
 * warnings, exported files on disk, reopened product state — never internal
 * document/store state.
 */

const CORE_DIR = fileURLToPath(new URL("./", import.meta.url)); // testing/e2e/harness/core/
const E2E_ROOT = resolve(CORE_DIR, "..", ".."); // testing/e2e/

/**
 * Directory of committed INPUT documents the file suites import.
 *
 * NOTE (human follow-up): the sample document BYTES are not committed yet — the
 * suites reference them by id and this directory is the agreed home, but a
 * maintainer must add the actual `.fig` files before the file specs can run
 * live. Until then the file-import specs stay `it.skip` with that reason.
 */
export const INPUT_DOCUMENTS_DIR = resolve(E2E_ROOT, "fixtures/documents");

/**
 * Directory the file suites treat as the product's export OUTPUT. It lives
 * under `artifacts/` so it is gitignored (generated, never committed).
 */
export const FILE_OUTPUT_DIR = resolve(E2E_ROOT, "artifacts/files");

/**
 * Ids of the committed input documents. `clean-import` is a document that
 * imports with zero fidelity warnings; `warnings-import` intentionally exercises
 * a lossy path so the visible warnings summary can be asserted.
 */
export type InputDocumentId = "clean-import.fig" | "warnings-import.fig";

/** Absolute path of a committed input document. */
export function inputDocumentPath(id: InputDocumentId): string {
  return resolve(INPUT_DOCUMENTS_DIR, id);
}

/** The web hidden file input the "Import .fig" control forwards to. */
const WEB_FILE_INPUT_SELECTOR = 'input[type="file"]';

export interface FileTransport {
  /**
   * Select `id` through the target's file-import transport. The visible import
   * control (button) is what a user clicks; this drives the underlying transport
   * the control forwards to (web upload input / native open panel), which is the
   * one detail that cannot be an accessible-name interaction.
   */
  importDocument(id: InputDocumentId): Promise<void>;
}

type FileImportAdapter = (
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
  absolutePath: string,
) => Promise<void>;

const FILE_IMPORT_ADAPTERS: Record<FileAdapterKey, FileImportAdapter> = {
  "web-upload": async (_target, _automationProfile, absolutePath) => {
    const remotePath = await browser.uploadFile(absolutePath);
    const input = await browser.$(WEB_FILE_INPUT_SELECTOR);
    await input.setValue(remotePath);
  },
  "macos-open-panel": async (target, automationProfile, absolutePath) => {
    await createMacOsShell(target, automationProfile).chooseFileInOpenDialog(
      absolutePath,
    );
  },
};

export function createFileTransport(
  target: Readonly<E2ETarget>,
  automationProfile: Readonly<AutomationProfile>,
): FileTransport {
  return Object.freeze({
    async importDocument(id: InputDocumentId): Promise<void> {
      const adapter =
        FILE_IMPORT_ADAPTERS[fileAdapterKey(target, automationProfile)];
      const path = inputDocumentPath(id);
      await adapter(target, automationProfile, path);
    },
  });
}

/**
 * The names of files the product has written to the export OUTPUT directory. A
 * missing directory reads as "no exports yet" (empty list) rather than an error,
 * so a spec can assert an export APPEARED without pre-seeding the directory.
 */
export async function listExportedFiles(): Promise<readonly string[]> {
  try {
    return await readdir(FILE_OUTPUT_DIR);
  } catch {
    return [];
  }
}
